import type { ExecutivePlugin } from "../contract";

export const workspaceHubPlugin: ExecutivePlugin = {
	id: "workspace-hub",
	nameKey: "plugin_workspace_hub_name",
	descriptionKey: "plugin_workspace_hub_desc",
	category: "operations",
	defaultEnabled: true,
	checkAvailability: () => ({ status: "ready" }),
	toolScopes: [
		{ name: "workspace_list_tasks", riskTier: 0 },
		{ name: "workspace_get_member_workload", riskTier: 0 },
		{ name: "workspace_upsert_task", riskTier: 1 },
		{ name: "workspace_batch_reassign", riskTier: 2 },
		{ name: "workspace_remove_member", riskTier: 3 },
	],
	createTools: () => ({}),
};
