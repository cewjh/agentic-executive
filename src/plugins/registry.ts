import type { ToolSet } from "ai";
import { DEFAULT_WORKSPACE_ID, type PluginId } from "../shared/constants";
import type { PluginSummary } from "../shared/types";
import type { AppEnv } from "../worker/env";
import type { ExecutivePlugin, PluginContext } from "./contract";
import { knowledgeHubPlugin } from "./knowledge-hub";
import { webResearchPlugin } from "./web-research";
import { workspaceHubPlugin } from "./workspace-hub";

export const BUILTIN_PLUGINS: readonly ExecutivePlugin[] = [
	workspaceHubPlugin,
	knowledgeHubPlugin,
	webResearchPlugin,
];

const PLUGIN_MAP = new Map<PluginId, ExecutivePlugin>(BUILTIN_PLUGINS.map((p) => [p.id, p]));

interface InstalledPluginRow {
	id: PluginId;
	enabled: number;
	updated_at: string;
}

export async function listPluginsWithState(
	db: D1Database,
	env: AppEnv,
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<PluginSummary[]> {
	const res = await db
		.prepare(
			"SELECT id, enabled, updated_at FROM workspace_plugins WHERE workspace_id = ? LIMIT 20",
		)
		.bind(workspaceId)
		.all<InstalledPluginRow>();
	const byId = new Map(res.results.map((r) => [r.id, r]));

	return BUILTIN_PLUGINS.map((plugin) => {
		const row = byId.get(plugin.id);
		return {
			id: plugin.id,
			nameKey: plugin.nameKey,
			descriptionKey: plugin.descriptionKey,
			category: plugin.category,
			enabled: row ? row.enabled === 1 : plugin.defaultEnabled,
			availability: plugin.checkAvailability(env),
			toolScopes: plugin.toolScopes,
			updatedAt: row?.updated_at ?? "",
		};
	});
}

export async function setPluginEnabled(
	db: D1Database,
	env: AppEnv,
	id: PluginId,
	enabled: boolean,
	now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<PluginSummary | null> {
	const plugin = PLUGIN_MAP.get(id);
	if (!plugin) return null;

	const updatedAt = now.toISOString();
	await db
		.prepare(
			`INSERT INTO workspace_plugins (workspace_id, id, enabled, config_json, updated_at)
			 VALUES (?, ?, ?, '{}', ?)
			 ON CONFLICT(workspace_id, id) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`,
		)
		.bind(workspaceId, id, enabled ? 1 : 0, updatedAt)
		.run();

	return {
		id: plugin.id,
		nameKey: plugin.nameKey,
		descriptionKey: plugin.descriptionKey,
		category: plugin.category,
		enabled,
		availability: plugin.checkAvailability(env),
		toolScopes: plugin.toolScopes,
		updatedAt,
	};
}

/**
 * Returns active ToolSet across enabled plugins.
 * Includes enabled plugins with graceful degradation (e.g., web-research returns
 * { unavailable: true, reasonCode: "missing_api_key" } instead of throwing).
 */
export async function getEnabledPluginTools(
	db: D1Database,
	ctx: PluginContext,
): Promise<{ tools: ToolSet; enabledPluginIds: PluginId[]; readyPluginIds: PluginId[] }> {
	const workspaceId = ctx.workspaceId ?? DEFAULT_WORKSPACE_ID;
	const plugins = await listPluginsWithState(db, ctx.env, workspaceId);
	const tools: ToolSet = {};
	const enabledPluginIds: PluginId[] = [];
	const readyPluginIds: PluginId[] = [];
	for (const state of plugins) {
		if (!state.enabled) continue;
		enabledPluginIds.push(state.id);
		if (state.availability.status === "ready") {
			readyPluginIds.push(state.id);
		}
		const plugin = PLUGIN_MAP.get(state.id);
		if (!plugin) continue;
		Object.assign(tools, plugin.createTools(ctx));
	}
	return { tools, enabledPluginIds, readyPluginIds };
}
