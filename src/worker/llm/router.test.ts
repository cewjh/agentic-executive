import { describe, expect, it } from "vitest";
import { FALLBACK_CHAT_MODEL, PRIMARY_CHAT_MODEL } from "../../shared/constants";
import { resolveModelRouteConfig } from "./router";

describe("LLM router policy", () => {
	it("routes standard mode with GEMINI_API_KEY via vendorKey='request' and Gemma 4 fallback", () => {
		const decision = resolveModelRouteConfig(
			{ AI_GATEWAY_ID: "agentic-executive-gw", GEMINI_API_KEY: "test-key" },
			{ privacyMode: "standard" },
		);
		expect(decision.provider).toBe("gemini_with_fallback");
		expect(decision.primaryModel).toBe(PRIMARY_CHAT_MODEL);
		expect(decision.fallbackModel).toBe(FALLBACK_CHAT_MODEL);
		expect(decision.vendorKey).toBe("request");
		expect(decision.reason).toBe("primary_ready");
	});

	it("forces Workers AI Gemma 4 on ZDR mode even when GEMINI_API_KEY exists", () => {
		const decision = resolveModelRouteConfig(
			{ AI_GATEWAY_ID: "agentic-executive-gw", GEMINI_API_KEY: "test-key" },
			{ privacyMode: "zdr" },
		);
		expect(decision.provider).toBe("workers_ai_only");
		expect(decision.primaryModel).toBe(FALLBACK_CHAT_MODEL);
		expect(decision.fallbackModel).toBeNull();
		expect(decision.vendorKey).toBe("none");
		expect(decision.reason).toBe("zdr_enforced");
	});

	it("falls back cleanly to Workers AI Gemma 4 when GEMINI_API_KEY is absent", () => {
		const decision = resolveModelRouteConfig({ AI_GATEWAY_ID: "agentic-executive-gw" });
		expect(decision.provider).toBe("workers_ai_only");
		expect(decision.primaryModel).toBe(FALLBACK_CHAT_MODEL);
		expect(decision.reason).toBe("missing_gemini_key");
	});
});
