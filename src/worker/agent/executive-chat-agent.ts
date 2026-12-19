import { AIChatAgent } from "@cloudflare/ai-chat";
import type { GenerateTextOnFinishCallback, ToolSet } from "ai";

/**
 * Minimal AIChatAgent Durable Object stub for Plan 003 scaffold.
 * chatRecovery is enabled by default in @cloudflare/ai-chat@0.13.0.
 * Full model routing, plugin tools, and 4-tier HITL engine arrive in Plan 006.
 */
export class ExecutiveChatAgent extends AIChatAgent<Env> {
	override chatStreamStallTimeoutMs = 60_000;

	override async onChatMessage(
		_onFinish: GenerateTextOnFinishCallback<ToolSet>,
	): Promise<Response | undefined> {
		return Response.json(
			{ ok: false, error: "chat_not_implemented_until_plan_006" },
			{ status: 501 },
		);
	}
}
