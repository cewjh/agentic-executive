import { createGoogleGenerativeAI } from "@ai-sdk/google";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import { createAI } from "agents/models/ai-sdk";
import {
	DEFAULT_AI_GATEWAY_ID,
	FALLBACK_CHAT_MODEL,
	PRIMARY_CHAT_MODEL,
} from "../../shared/constants";
import type { AppEnv } from "../env";

export type PrivacyMode = "standard" | "zdr";

export interface ModelRouteOptions {
	privacyMode?: PrivacyMode;
	gatewayId?: string;
}

export interface ModelRouteDecision {
	provider: "gemini_with_fallback" | "workers_ai_only";
	primaryModel: string;
	fallbackModel: string | null;
	vendorKey: "request" | "none";
	gatewayId: string;
	privacyMode: PrivacyMode;
	reason: "primary_ready" | "zdr_enforced" | "missing_gemini_key";
}

export function resolveModelRouteConfig(
	env: Pick<AppEnv, "AI_GATEWAY_ID" | "GEMINI_API_KEY">,
	opts: ModelRouteOptions = {},
): ModelRouteDecision {
	const privacyMode: PrivacyMode = opts.privacyMode ?? "standard";
	const gatewayId = opts.gatewayId?.trim() || env.AI_GATEWAY_ID?.trim() || DEFAULT_AI_GATEWAY_ID;
	const hasGeminiKey = Boolean(env.GEMINI_API_KEY?.trim());

	if (privacyMode === "zdr") {
		return {
			provider: "workers_ai_only",
			primaryModel: FALLBACK_CHAT_MODEL,
			fallbackModel: null,
			vendorKey: "none",
			gatewayId,
			privacyMode,
			reason: "zdr_enforced",
		};
	}

	if (!hasGeminiKey) {
		return {
			provider: "workers_ai_only",
			primaryModel: FALLBACK_CHAT_MODEL,
			fallbackModel: null,
			vendorKey: "none",
			gatewayId,
			privacyMode,
			reason: "missing_gemini_key",
		};
	}

	return {
		provider: "gemini_with_fallback",
		primaryModel: PRIMARY_CHAT_MODEL,
		fallbackModel: FALLBACK_CHAT_MODEL,
		vendorKey: "request",
		gatewayId,
		privacyMode,
		reason: "primary_ready",
	};
}

/**
 * Shared AI Gateway + createAI router (reused by Plan 005 conflict detection and Plan 006 agent).
 * Always passes vendorKey: "request" when authenticating Gemini via Worker secret so AI Gateway
 * does not strip x-goog-api-key. Never spills ZDR sessions to unpaid Gemini Free Tier (Invariant #13).
 */
export function createRoutedChatModel(
	env: Pick<AppEnv, "AI" | "AI_GATEWAY_ID" | "GEMINI_API_KEY">,
	opts: ModelRouteOptions = {},
): { model: LanguageModelV4; decision: ModelRouteDecision } {
	const decision = resolveModelRouteConfig(env, opts);
	const ai = createAI({ binding: env.AI, id: decision.gatewayId });

	if (decision.provider === "workers_ai_only") {
		return {
			model: ai(FALLBACK_CHAT_MODEL),
			decision,
		};
	}

	const google = createGoogleGenerativeAI({ apiKey: env.GEMINI_API_KEY?.trim() });
	return {
		model: ai(google(PRIMARY_CHAT_MODEL), {
			vendorKey: "request",
			fallback: [FALLBACK_CHAT_MODEL],
		}),
		decision,
	};
}
