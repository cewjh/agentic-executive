import { DEFAULT_WORKSPACE_ID } from "../../shared/constants";
import { createKbTools } from "../../worker/agent/tools/kb-tools";
import type { ExecutivePlugin } from "../contract";

export const knowledgeHubPlugin: ExecutivePlugin = {
	id: "knowledge-hub",
	nameKey: "plugin_knowledge_hub_name",
	descriptionKey: "plugin_knowledge_hub_desc",
	category: "knowledge",
	defaultEnabled: true,
	checkAvailability: () => ({ status: "ready" }),
	toolScopes: [
		{ name: "kb_search", riskTier: 0 },
		{ name: "kb_save_memory", riskTier: 1 },
		{ name: "kb_ingest_attachment", riskTier: 1 },
		{ name: "kb_delete_item", riskTier: 3 },
	],
	createTools: (ctx) =>
		createKbTools(
			ctx.env,
			ctx.locale,
			ctx.replyLanguageMode ?? "auto",
			ctx.sessionId,
			ctx.workspaceId ?? DEFAULT_WORKSPACE_ID,
		),
};
