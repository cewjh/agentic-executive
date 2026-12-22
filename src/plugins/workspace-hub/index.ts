import { DEFAULT_WORKSPACE_ID } from "../../shared/constants";
import { createWorkspaceTools } from "../../worker/agent/tools/workspace-tools";
import type { ExecutivePlugin } from "../contract";

export const workspaceHubPlugin: ExecutivePlugin = {
	id: "workspace-hub",
	nameKey: "plugin_workspace_hub_name",
	descriptionKey: "plugin_workspace_hub_desc",
	category: "operations",
	defaultEnabled: true,
	checkAvailability: () => ({ status: "ready" }),
	toolScopes: [
		{ name: "workspace_search", riskTier: 0 },
		{ name: "workspace_get_member_workload", riskTier: 0 },
		{ name: "workspace_delete_preview", riskTier: 0 },
		{ name: "workspace_upsert_task", riskTier: 1 },
		{ name: "workspace_bulk_reassign", riskTier: 2 },
		{ name: "workspace_bulk_update_tasks", riskTier: 2 },
		{ name: "workspace_bulk_create_tasks", riskTier: 2 },
		{ name: "workspace_bulk_create_members", riskTier: 2 },
		{ name: "workspace_bulk_remove_members", riskTier: 3 },
		{ name: "workspace_manage_member", riskTier: 3 },
	],
	createTools: (ctx) =>
		createWorkspaceTools(
			ctx.env.DB,
			ctx.locale,
			ctx.replyLanguageMode ?? "auto",
			ctx.workspaceId ?? DEFAULT_WORKSPACE_ID,
		),
};
