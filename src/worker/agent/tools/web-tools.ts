import { type ToolSet, tool } from "ai";
import { z } from "zod";
import { DEFAULT_AI_GATEWAY_ID } from "../../../shared/constants";
import type { AppEnv } from "../../env";

export function createWebTools(env: AppEnv): ToolSet {
	return {
		web_search: tool({
			description:
				"Search the live web for external company, competitor, or documentation updates. Gracefully returns unavailable when no API key secret is configured.",
			inputSchema: z.object({
				query: z.string().min(1).max(500),
				limit: z.number().int().min(1).max(10).optional(),
			}),
			execute: async ({ query, limit }) => {
				if (!env.WEB_SEARCH_API_KEY?.trim()) {
					return {
						unavailable: true,
						reasonCode: "missing_api_key",
						sources: [],
					};
				}
				try {
					const gatewayId = env.AI_GATEWAY_ID?.trim() || DEFAULT_AI_GATEWAY_ID;
					const res = await env.AI.websearch({
						gatewayId,
						query,
						limit: limit ?? 5,
					});
					if (!res.ok) {
						return {
							unavailable: true,
							reasonCode: `web_search_http_${res.status}`,
							sources: [],
						};
					}
					const payload = (await res.json()) as {
						items?: Array<{ url?: string; title?: string; description?: string }>;
					};
					return {
						unavailable: false,
						sources: (payload.items ?? []).slice(0, limit ?? 5).map((item) => ({
							url: item.url ?? "",
							title: item.title ?? item.url ?? "",
							snippet: item.description ?? "",
						})),
					};
				} catch {
					return {
						unavailable: true,
						reasonCode: "web_search_error",
						sources: [],
					};
				}
			},
		}),
	};
}
