import { AIChatAgent, type OnChatMessageOptions } from "@cloudflare/ai-chat";
import { pipeJsonRender } from "@json-render/core";
import {
	convertToModelMessages,
	createUIMessageStream,
	createUIMessageStreamResponse,
	type GenerateTextOnFinishCallback,
	stepCountIs,
	streamText,
	type ToolSet,
} from "ai";
import { getEnabledPluginTools } from "../../plugins/registry";
import { MAX_AGENT_STEPS } from "../../shared/constants";
import { ChatBodyOptionsSchema } from "../../shared/schemas";
import type { ExecutiveAgentState } from "../../shared/types";
import { loadKnowledgeManifest } from "../kb/manifest";
import { createRoutedChatModel } from "../llm/router";
import { createWorkerTelemetry } from "../observability/langfuse";
import { hydrateLatestTurnR2Attachments, stripHistoricalBase64Payloads } from "./history-hygiene";
import { evaluateToolHitlPolicy } from "./hitl-policy";
import { buildSystemPrompt, prepareAgentStep } from "./prompts";
import { createRenderUiTool } from "./tools/ui-tools";

/**
 * Durable ExecutiveChatAgent Durable Object (Plan 006).
 * - chatRecovery is enabled by default in @cloudflare/ai-chat@0.13.0 (never set inside onStart!)
 * - Persists locale, replyLanguageMode, and privacyMode in DO state (zero AsyncLocalStorage).
 * - Uses AI SDK v7 streamText + toolApproval for deterministic server-side Tier 0-3 HITL.
 */
export class ExecutiveChatAgent extends AIChatAgent<Env, ExecutiveAgentState> {
	override chatStreamStallTimeoutMs = 60_000;

	override initialState: ExecutiveAgentState = {
		locale: "en",
		replyLanguageMode: "auto",
		privacyMode: "standard",
	};

	override async onChatMessage(
		onFinish: GenerateTextOnFinishCallback<ToolSet>,
		options?: OnChatMessageOptions,
	): Promise<Response | undefined> {
		const parsedBody = ChatBodyOptionsSchema.safeParse(options?.body ?? {});
		const currentState = this.state ?? this.initialState;
		const locale =
			parsedBody.success && parsedBody.data.locale ? parsedBody.data.locale : currentState.locale;
		const replyLanguageMode =
			parsedBody.success && parsedBody.data.replyLanguageMode
				? parsedBody.data.replyLanguageMode
				: currentState.replyLanguageMode;
		const privacyMode =
			parsedBody.success && parsedBody.data.privacyMode
				? parsedBody.data.privacyMode
				: currentState.privacyMode;

		if (
			locale !== currentState.locale ||
			replyLanguageMode !== currentState.replyLanguageMode ||
			privacyMode !== currentState.privacyMode
		) {
			this.setState({ locale, replyLanguageMode, privacyMode });
		}

		const [{ tools, enabledPluginIds, readyPluginIds }, knowledgeManifest] = await Promise.all([
			getEnabledPluginTools(this.env.DB, {
				env: this.env,
				locale,
				replyLanguageMode,
				sessionId: this.name,
			}),
			loadKnowledgeManifest(this.env.DB).catch(() => undefined),
		]);

		const system = buildSystemPrompt({
			locale,
			replyLanguageMode,
			enabledPlugins: enabledPluginIds,
			standaloneMode: readyPluginIds.length === 0,
			knowledgeManifest: enabledPluginIds.includes("knowledge-hub") ? knowledgeManifest : undefined,
		});

		const { model } = createRoutedChatModel(this.env, { privacyMode });
		// ZDR sessions never export prompts, tool I/O, or media to external Langfuse Cloud.
		const sessionId = this.name;
		const telemetry = createWorkerTelemetry(this.env, {
			privacyMode,
			turnAttributes: {
				sessionId,
				tags: [
					`locale:${locale}`,
					`privacy:${privacyMode}`,
					...readyPluginIds.map((id) => `plugin:${id}`),
				],
				metadata: {
					locale,
					replyLanguageMode,
					privacyMode,
				},
			},
		});
		const sanitized = stripHistoricalBase64Payloads(this.messages);
		const hydrated = await hydrateLatestTurnR2Attachments(sanitized, this.env.KB_BUCKET, this.name);
		const modelMessages = await convertToModelMessages(hydrated);
		const db = this.env.DB;
		const ctx = this.ctx;

		const stream = createUIMessageStream({
			execute: async ({ writer }) => {
				const emitStatus = (code: string, params: Record<string, string | number> = {}) => {
					try {
						writer.write({
							type: "data-status",
							data: { code, params },
							transient: true,
						});
					} catch {
						// stream already closed
					}
				};

				emitStatus("trace_thinking");

				const result = telemetry.withAttributes(
					{
						sessionId,
						tags: [
							`locale:${locale}`,
							`privacy:${privacyMode}`,
							...readyPluginIds.map((id) => `plugin:${id}`),
						],
						metadata: {
							locale,
							replyLanguageMode,
							privacyMode,
						},
					},
					() =>
						streamText({
							model,
							system,
							messages: modelMessages,
							tools: {
								...tools,
								render_ui: createRenderUiTool(locale, replyLanguageMode),
							},
							toolChoice: "auto",
							maxOutputTokens: 2048,
							stopWhen: stepCountIs(MAX_AGENT_STEPS),
							prepareStep: ({ stepNumber }) =>
								prepareAgentStep({
									stepNumber,
									maxSteps: MAX_AGENT_STEPS,
									baseSystem: system,
								}),
							onStepStart: ({ stepNumber }) => {
								if (stepNumber > 0) {
									emitStatus("trace_synthesizing");
								}
							},
							onToolExecutionStart: ({ toolCall }) => {
								emitStatus("trace_tool", { tool: toolCall.toolName });
							},
							abortSignal: options?.abortSignal,
							telemetry: telemetry.enabled
								? {
										isEnabled: true,
										functionId: "executive-chat-turn",
										integrations: telemetry.integration ? [telemetry.integration] : undefined,
									}
								: { isEnabled: false },
							toolApproval: async ({ toolCall }) => {
								const evaluation = await evaluateToolHitlPolicy(toolCall.toolName, toolCall.input, {
									db,
								});
								if (evaluation.decision === "user-approval") {
									return {
										type: "user-approval",
										reason: JSON.stringify(evaluation.reason ?? {}),
									};
								}
								return evaluation.decision;
							},
							onError: () => {
								void telemetry.flush(ctx);
							},
							onFinish: async (event) => {
								await onFinish(event);
								await telemetry.flush(ctx);
							},
						}),
				);

				writer.merge(pipeJsonRender(result.toUIMessageStream({ sendReasoning: true })));
			},
			onError: (err) => {
				void telemetry.flush(ctx);
				return err instanceof Error ? err.message : "stream_error";
			},
		});

		return createUIMessageStreamResponse({ stream });
	}
}
