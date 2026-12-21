import type { AppEnv } from "../env";

export interface RateLimitCheckResult {
	allowed: boolean;
	retryAfterSec?: number;
	code?: "RATE_LIMITED";
}

export async function checkRateLimit(
	binding: RateLimit | undefined,
	key: string,
	windowSeconds: 10 | 60,
): Promise<RateLimitCheckResult> {
	if (!binding) {
		return { allowed: true };
	}
	const { success } = await binding.limit({ key });
	if (success) {
		return { allowed: true };
	}
	return {
		allowed: false,
		retryAfterSec: windowSeconds,
		code: "RATE_LIMITED",
	};
}

export async function checkChatBurstLimits(
	env: Pick<AppEnv, "RL_CHAT_WS" | "RL_CHAT_IP">,
	workspaceId: string,
	clientIp: string,
): Promise<RateLimitCheckResult> {
	const wsResult = await checkRateLimit(env.RL_CHAT_WS, `ws:${workspaceId}`, 10);
	if (!wsResult.allowed) {
		return wsResult;
	}
	return checkRateLimit(env.RL_CHAT_IP, `ip:${clientIp}`, 60);
}

export async function checkUploadBurstLimits(
	env: Pick<AppEnv, "RL_UPLOAD_WS" | "RL_UPLOAD_IP">,
	workspaceId: string,
	clientIp: string,
): Promise<RateLimitCheckResult> {
	const wsResult = await checkRateLimit(env.RL_UPLOAD_WS, `ws:${workspaceId}`, 60);
	if (!wsResult.allowed) {
		return wsResult;
	}
	return checkRateLimit(env.RL_UPLOAD_IP, `ip:${clientIp}`, 60);
}

export function jsonRateLimitResponse(retryAfterSec: number): Response {
	const normalized = Math.max(1, Math.ceil(retryAfterSec));
	return new Response(
		JSON.stringify({
			ok: false,
			error: "RATE_LIMITED",
			retryAfterSec: normalized,
		}),
		{
			status: 429,
			headers: {
				"content-type": "application/json; charset=utf-8",
				"retry-after": String(normalized),
			},
		},
	);
}
