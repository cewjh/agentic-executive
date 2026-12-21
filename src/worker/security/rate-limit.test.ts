import { describe, expect, it, vi } from "vitest";
import {
	checkChatBurstLimits,
	checkRateLimit,
	checkUploadBurstLimits,
	jsonRateLimitResponse,
} from "./rate-limit";

function createMockLimiter(results: boolean[]) {
	let idx = 0;
	const limit = vi.fn(async ({ key: _key }: { key: string }) => {
		const success = results[idx] ?? true;
		idx += 1;
		return { success };
	});
	return { binding: { limit } as unknown as RateLimit, limit };
}

describe("rate-limit helpers", () => {
	it("fails open when binding is undefined", async () => {
		expect(await checkRateLimit(undefined, "ip:1.2.3.4", 60)).toEqual({ allowed: true });
	});

	it("returns RATE_LIMITED and windowSeconds when binding denies", async () => {
		const mock = createMockLimiter([true, false]);
		expect(await checkRateLimit(mock.binding, "ws:abc", 10)).toEqual({ allowed: true });
		expect(await checkRateLimit(mock.binding, "ws:abc", 10)).toEqual({
			allowed: false,
			retryAfterSec: 10,
			code: "RATE_LIMITED",
		});
		expect(mock.limit).toHaveBeenCalledWith({ key: "ws:abc" });
	});

	it("checks RL_CHAT_WS before RL_CHAT_IP and short-circuits on workspace burst", async () => {
		const wsLimiter = createMockLimiter([false]);
		const ipLimiter = createMockLimiter([true]);
		const res = await checkChatBurstLimits(
			{ RL_CHAT_WS: wsLimiter.binding, RL_CHAT_IP: ipLimiter.binding },
			"ws123",
			"203.0.113.5",
		);
		expect(res).toEqual({ allowed: false, retryAfterSec: 10, code: "RATE_LIMITED" });
		expect(wsLimiter.limit).toHaveBeenCalledWith({ key: "ws:ws123" });
		expect(ipLimiter.limit).not.toHaveBeenCalled();

		const wsOk = createMockLimiter([true]);
		const ipBlocked = createMockLimiter([false]);
		const res2 = await checkChatBurstLimits(
			{ RL_CHAT_WS: wsOk.binding, RL_CHAT_IP: ipBlocked.binding },
			"ws123",
			"203.0.113.5",
		);
		expect(res2).toEqual({ allowed: false, retryAfterSec: 60, code: "RATE_LIMITED" });
		expect(ipBlocked.limit).toHaveBeenCalledWith({ key: "ip:203.0.113.5" });
	});

	it("checks RL_UPLOAD_WS before RL_UPLOAD_IP with 60s window", async () => {
		const wsLimiter = createMockLimiter([true]);
		const ipLimiter = createMockLimiter([false]);
		const res = await checkUploadBurstLimits(
			{ RL_UPLOAD_WS: wsLimiter.binding, RL_UPLOAD_IP: ipLimiter.binding },
			"ws999",
			"198.51.100.2",
		);
		expect(res).toEqual({ allowed: false, retryAfterSec: 60, code: "RATE_LIMITED" });
		expect(wsLimiter.limit).toHaveBeenCalledWith({ key: "ws:ws999" });
		expect(ipLimiter.limit).toHaveBeenCalledWith({ key: "ip:198.51.100.2" });
	});

	it("builds a standardized 429 JSON response with Retry-After header", async () => {
		const response = jsonRateLimitResponse(10);
		expect(response.status).toBe(429);
		expect(response.headers.get("retry-after")).toBe("10");
		expect(response.headers.get("content-type")).toContain("application/json");
		expect(await response.json()).toEqual({
			ok: false,
			error: "RATE_LIMITED",
			retryAfterSec: 10,
		});
	});
});
