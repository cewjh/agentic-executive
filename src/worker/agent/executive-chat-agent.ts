import { AIChatAgent, type OnChatMessageOptions } from "@cloudflare/ai-chat";
import { pipeJsonRender } from "@json-render/core";
import { SpanStatusCode } from "@opentelemetry/api";
import type { AgentContext, Connection, ConnectionContext } from "agents";
import {
	convertToModelMessages,
	createUIMessageStream,
	createUIMessageStreamResponse,
	type GenerateTextOnFinishCallback,
	type ModelMessage,
	stepCountIs,
	streamText,
	type ToolSet,
} from "ai";
import { getEnabledPluginTools } from "../../plugins/registry";
import {
	MAX_AGENT_STEPS,
	MAX_ATTACHMENTS_PER_TURN,
	MAX_CHAT_MESSAGE_CHARS,
	MAX_DAILY_CHAT_TURNS,
	WORKSPACE_TTL_HOURS,
} from "../../shared/constants";
import { formatZonedTurnContext, isValidIanaTimeZone } from "../../shared/scheduling";
import { ChatBodyOptionsSchema } from "../../shared/schemas";
import type { ChatLimitNotice, ExecutiveAgentState } from "../../shared/types";
import { getNextUtcMidnightIso, reserveChatTurn, touchWorkspaceIfStale } from "../db/queries";
import { loadKnowledgeManifest } from "../kb/manifest";
import { createRoutedChatModel } from "../llm/router";
import { createWorkerTelemetry } from "../observability/langfuse";
import { checkChatBurstLimits } from "../security/rate-limit";
import { parseAgentRoomName } from "../security/session";
import { hydrateLatestTurnR2Attachments, stripHistoricalBase64Payloads } from "./history-hygiene";
import { evaluateToolHitlPolicy } from "./hitl-policy";
import {
	buildSystemPrompt,
	formatTurnContextBlock,
	prepareAgentStep,
	resolveStepErrorNoticeCode,
} from "./prompts";
import { createKbTools } from "./tools/kb-tools";
import { createScheduleTools } from "./tools/schedule-tools";
import { createRenderUiTool } from "./tools/ui-tools";
import { createSerialQueue } from "./tools/workspace-tools";

const ATTACHMENT_MARKER_COUNT_RE = /\[Attachment:/g;
const ATTACHMENT_MARKER_LINE_RE = /\[Attachment:[^\]]*\]/g;
const EXPIRY_CHECK_THROTTLE_MS = 3_600_000;

function isUpstreamCapacityError(err: unknown): boolean {
	const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err ?? "");
	return /\b429\b|rate[-_\s]?limit|resource_exhausted|quota exceeded|too many requests/i.test(msg);
}

export function appendTurnContextToLastUserMessage(
	messages: ModelMessage[],
	turnContextBlock: string,
): ModelMessage[] {
	for (let i = messages.length - 1; i >= 0; i -= 1) {
		const msg = messages[i];
		if (!msg) {
			continue;
		}
		if (msg.role !== "user") {
			continue;
		}
		const updated = [...messages];
		if (typeof msg.content === "string") {
			updated[i] = {
				...msg,
				content: msg.content ? `${msg.content}\n\n${turnContextBlock}` : turnContextBlock,
			};
		} else if (Array.isArray(msg.content)) {
			updated[i] = {
				...msg,
				content: [
					...msg.content,
					{
						type: "text" as const,
						text: msg.content.length === 0 ? turnContextBlock : `\n\n${turnContextBlock}`,
					},
				],
			};
		}
		return updated;
	}
	return messages;
}

export function isToolApprovalFrame(message: unknown): boolean {
	if (typeof message !== "string" || !message.includes("cf_agent_tool_approval")) {
		return false;
	}
	try {
		const parsed = JSON.parse(message) as { type?: unknown };
		return parsed?.type === "cf_agent_tool_approval";
	} catch {
		return false;
	}
}

export function recordTelemetryError(
	telemetry: ReturnType<typeof createWorkerTelemetry>,
	name: string,
	message: string,
	attrs: Record<string, string | number | boolean>,
): void {
	const span = telemetry.startSpan(name, attrs);
	if (!span) return;
	span.setStatus({ code: SpanStatusCode.ERROR, message: message.slice(0, 300) });
	span.end();
}

/**
 * Durable ExecutiveChatAgent Durable Object (Plan 006 + Plan 009).
 * - chatRecovery is enabled by default in @cloudflare/ai-chat@0.13.0 (never set inside onStart!)
 * - Persists locale, replyLanguageMode, privacyMode, and quota in DO state (zero AsyncLocalStorage).
 * - Enforces room-name tenant isolation, burst rate limits, and atomic daily quotas on fresh turns.
 * - Uses AI SDK v7 streamText + toolApproval for deterministic server-side Tier 0-3 HITL.
 */
export class ExecutiveChatAgent extends AIChatAgent<Env, ExecutiveAgentState> {
	override chatStreamStallTimeoutMs = 60_000;
	private readonly enqueueApprovalFrame = createSerialQueue();
	private clientIp = "unknown";
	private lastExpiryCheckMs = 0;

	constructor(ctx: AgentContext, env: Env) {
		super(ctx, env);
		const baseOnMessage = this.onMessage.bind(this);
		this.onMessage = async (connection, message) => {
			if (isToolApprovalFrame(message)) {
				return this.enqueueApprovalFrame(async () => baseOnMessage(connection, message));
			}
			return baseOnMessage(connection, message);
		};
	}

	override initialState: ExecutiveAgentState = {
		locale: "en",
		replyLanguageMode: "auto",
		privacyMode: "standard",
	};

	private resolveClientIp(): string {
		if (this.clientIp !== "unknown") {
			return this.clientIp;
		}
		for (const conn of this.getConnections<{ clientIp?: string }>()) {
			const stateIp = conn.state?.clientIp;
			if (stateIp && stateIp !== "unknown") {
				this.clientIp = stateIp;
				return stateIp;
			}
		}
		return "unknown";
	}

	private async ensureExpiryAlarm(): Promise<void> {
		const nowMs = Date.now();
		if (nowMs - this.lastExpiryCheckMs < EXPIRY_CHECK_THROTTLE_MS) {
			return;
		}
		this.lastExpiryCheckMs = nowMs;

		const nowSec = Math.floor(nowMs / 1000);
		const ttlSec = WORKSPACE_TTL_HOURS * 3600;
		const halfTtlSec = Math.floor(ttlSec / 2);

		const existing = this.getSchedules({ type: "delayed" }).filter(
			(s) => s.callback === "expireSession",
		);
		const validSchedule = existing.find(
			(s) => s.type === "delayed" && s.time - nowSec >= halfTtlSec,
		);
		if (validSchedule) {
			return;
		}

		for (const sched of existing) {
			await this.cancelSchedule(sched.id);
		}
		await this.schedule(ttlSec, "expireSession", {});
	}

	async expireSession(): Promise<void> {
		await this.destroy();
	}

	override onConnect(connection: Connection, ctx: ConnectionContext): void {
		const ip =
			ctx.request.headers.get("x-client-ip")?.trim() ||
			ctx.request.headers.get("cf-connecting-ip")?.trim() ||
			"unknown";
		this.clientIp = ip || "unknown";
		connection.setState({ clientIp: this.clientIp });
		void this.ensureExpiryAlarm().catch(() => {});
	}

	private buildLimitStreamResponse(notice: ChatLimitNotice): Response {
		const stream = createUIMessageStream({
			execute: ({ writer }) => {
				writer.write({
					type: "data-limit",
					data: notice,
					transient: true,
				});
			},
		});
		return createUIMessageStreamResponse({ stream });
	}

	override async onChatMessage(
		onFinish: GenerateTextOnFinishCallback<ToolSet>,
		options?: OnChatMessageOptions,
	): Promise<Response | undefined> {
		const room = parseAgentRoomName(this.name);
		if (!room) {
			return new Response(JSON.stringify({ ok: false, error: "forbidden_room" }), {
				status: 403,
				headers: { "content-type": "application/json; charset=utf-8" },
			});
		}
		const { workspaceId, threadId } = room;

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
		const rawTimeZone = parsedBody.success ? parsedBody.data.timeZone : undefined;
		const timeZone =
			rawTimeZone && isValidIanaTimeZone(rawTimeZone)
				? rawTimeZone
				: currentState.timeZone && isValidIanaTimeZone(currentState.timeZone)
					? currentState.timeZone
					: "UTC";

		const lastMessage = this.messages[this.messages.length - 1];
		const isFreshUserTurn = options?.continuation !== true && lastMessage?.role === "user";
		const clientIp = this.resolveClientIp();

		if (isFreshUserTurn) {
			const userText = lastMessage.parts
				.filter(
					(p): p is { type: "text"; text: string } =>
						p.type === "text" && typeof p.text === "string",
				)
				.map((p) => p.text)
				.join("");

			const attachmentCount = (userText.match(ATTACHMENT_MARKER_COUNT_RE) ?? []).length;
			if (attachmentCount > MAX_ATTACHMENTS_PER_TURN) {
				return this.buildLimitStreamResponse({
					code: "TOO_MANY_ATTACHMENTS",
					limit: MAX_ATTACHMENTS_PER_TURN,
				});
			}
			const strippedText = userText.replace(ATTACHMENT_MARKER_LINE_RE, "").trim();
			if (
				strippedText.length > MAX_CHAT_MESSAGE_CHARS ||
				userText.length > MAX_CHAT_MESSAGE_CHARS + MAX_ATTACHMENTS_PER_TURN * 300
			) {
				return this.buildLimitStreamResponse({
					code: "MESSAGE_TOO_LONG",
					limit: MAX_CHAT_MESSAGE_CHARS,
				});
			}

			const burst = await checkChatBurstLimits(this.env, workspaceId, clientIp);
			if (!burst.allowed) {
				return this.buildLimitStreamResponse({
					code: "RATE_LIMITED",
					retryAfterSec: burst.retryAfterSec ?? 10,
				});
			}

			const reserved = await reserveChatTurn(this.env.DB, workspaceId, MAX_DAILY_CHAT_TURNS);
			this.setState({
				locale,
				replyLanguageMode,
				privacyMode,
				timeZone,
				quota: reserved.quota,
			});
			if (!reserved.allowed) {
				return this.buildLimitStreamResponse({
					code: "DAILY_CHAT_QUOTA_EXCEEDED",
					resetAt: reserved.quota.resetAt,
					used: reserved.quota.chatTurnsUsed,
					limit: reserved.quota.chatTurnsLimit,
				});
			}

			void this.ensureExpiryAlarm().catch(() => {});
			void touchWorkspaceIfStale(this.env.DB, workspaceId).catch(() => {});
		} else if (
			locale !== currentState.locale ||
			replyLanguageMode !== currentState.replyLanguageMode ||
			privacyMode !== currentState.privacyMode ||
			timeZone !== currentState.timeZone
		) {
			this.setState({
				...currentState,
				locale,
				replyLanguageMode,
				privacyMode,
				timeZone,
			});
		}

		const [{ tools, enabledPluginIds, readyPluginIds }, knowledgeManifest] = await Promise.all([
			getEnabledPluginTools(this.env.DB, {
				env: this.env,
				locale,
				workspaceId,
				replyLanguageMode,
				sessionId: threadId,
			}),
			loadKnowledgeManifest(this.env.DB, workspaceId).catch(() => undefined),
		]);

		// Overlay KB tools with verified clientIp so chat-triggered ingestion enforces RL_UPLOAD_IP accurately.
		if (enabledPluginIds.includes("knowledge-hub")) {
			Object.assign(
				tools,
				createKbTools(this.env, locale, replyLanguageMode, threadId, workspaceId, clientIp),
			);
		}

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
				userId: workspaceId,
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
		const hydrated = await hydrateLatestTurnR2Attachments(
			sanitized,
			this.env.KB_BUCKET,
			threadId,
			workspaceId,
		);
		const modelMessages = appendTurnContextToLastUserMessage(
			await convertToModelMessages(hydrated),
			formatTurnContextBlock(formatZonedTurnContext(new Date(), timeZone, locale)),
		);
		const scheduleTools = createScheduleTools(this.env, {
			workspaceId,
			locale,
			defaultTimeZone: timeZone,
			replyLanguageMode,
		});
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

				const emitLimit = (notice: ChatLimitNotice) => {
					try {
						writer.write({
							type: "data-limit",
							data: notice,
							transient: true,
						});
					} catch {
						// stream already closed
					}
				};

				emitStatus("trace_thinking");
				let currentStepToolCalls = 0;

				const result = telemetry.withAttributes(
					{
						sessionId,
						userId: workspaceId,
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
								...scheduleTools,
								render_ui: createRenderUiTool(locale, replyLanguageMode),
							},
							toolChoice: "auto",
							maxOutputTokens: 2048,
							maxRetries: 0,
							stopWhen: stepCountIs(MAX_AGENT_STEPS),
							prepareStep: ({ stepNumber }) =>
								prepareAgentStep({
									stepNumber,
									maxSteps: MAX_AGENT_STEPS,
									baseSystem: system,
								}),
							onStepStart: ({ stepNumber }) => {
								currentStepToolCalls = 0;
								if (stepNumber > 0) {
									emitStatus("trace_synthesizing");
								}
							},
							onToolExecutionStart: ({ toolCall }) => {
								currentStepToolCalls += 1;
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
									workspaceId,
									defaultTimeZone: timeZone,
									locale,
								});
								if (evaluation.decision === "user-approval") {
									return {
										type: "user-approval",
										reason: JSON.stringify(evaluation.reason ?? {}),
									};
								}
								return evaluation.decision;
							},
							onStepEnd: (event) => {
								if (event.finishReason === "error") {
									const rawReason = String(event.rawFinishReason ?? "unknown");
									recordTelemetryError(
										telemetry,
										"agent.step_finish_error",
										`Model step finished with error (${rawReason})`,
										{
											finishReason: event.finishReason,
											rawFinishReason: rawReason,
											stepNumber: event.stepNumber,
											toolCallCount: event.toolCalls.length,
										},
									);
									emitLimit({
										code: resolveStepErrorNoticeCode(
											Math.max(event.toolCalls.length, currentStepToolCalls),
										),
									});
									void telemetry.flush(ctx);
								}
							},
							onError: ({ error }) => {
								const isCapacity = isUpstreamCapacityError(error);
								const errorMessage =
									error instanceof Error
										? `${error.name}: ${error.message}`
										: String(error ?? "stream_error");
								recordTelemetryError(telemetry, "agent.stream_error", errorMessage, {
									capacityError: isCapacity,
								});
								void telemetry.flush(ctx);
								if (isCapacity) {
									emitLimit({
										code: "DEMO_CAPACITY_REACHED",
										resetAt: getNextUtcMidnightIso(),
									});
								} else {
									emitLimit({ code: resolveStepErrorNoticeCode(currentStepToolCalls) });
								}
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
				if (isUpstreamCapacityError(err)) {
					return "DEMO_CAPACITY_REACHED";
				}
				return err instanceof Error ? err.message : "stream_error";
			},
		});

		return createUIMessageStreamResponse({ stream });
	}
}
