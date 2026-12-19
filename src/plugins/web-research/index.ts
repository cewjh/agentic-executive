import { createWebTools } from "../../worker/agent/tools/web-tools";
import type { ExecutivePlugin } from "../contract";

export const webResearchPlugin: ExecutivePlugin = {
	id: "web-research",
	nameKey: "plugin_web_research_name",
	descriptionKey: "plugin_web_research_desc",
	category: "research",
	defaultEnabled: true,
	requiredEnvHint: "WEB_SEARCH_API_KEY",
	checkAvailability: (env) => {
		const key = env.WEB_SEARCH_API_KEY?.trim();
		if (!key) {
			return {
				status: "missing_api_key",
				envVar: "WEB_SEARCH_API_KEY",
				messageCode: "marketplace_status_missing_key",
			};
		}
		return { status: "ready" };
	},
	toolScopes: [{ name: "web_search", riskTier: 0 }],
	createTools: (ctx) => createWebTools(ctx.env, ctx.locale, ctx.replyLanguageMode ?? "auto"),
};
