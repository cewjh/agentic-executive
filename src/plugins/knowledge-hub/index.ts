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
		{ name: "kb_remember", riskTier: 1 },
		{ name: "kb_resolve_conflict", riskTier: 2 },
		{ name: "kb_delete_document", riskTier: 3 },
	],
	createTools: () => ({}),
};
