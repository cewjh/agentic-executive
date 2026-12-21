import { Hono } from "hono";
import { listPluginsWithState, setPluginEnabled } from "../../plugins/registry";
import { PluginIdSchema, TogglePluginInputSchema } from "../../shared/schemas";
import type { WorkerAppEnv } from "./session";

export const pluginsRoutes = new Hono<WorkerAppEnv>();

pluginsRoutes.get("/", async (c) => {
	const workspaceId = c.get("workspaceId");
	const plugins = await listPluginsWithState(c.env.DB, c.env, workspaceId);
	return c.json({ plugins });
});

pluginsRoutes.patch("/:id", async (c) => {
	const idParsed = PluginIdSchema.safeParse(c.req.param("id"));
	if (!idParsed.success) {
		return c.json({ ok: false, error: "invalid_plugin_id" }, 400);
	}

	const raw = await c.req.json().catch(() => null);
	const bodyParsed = TogglePluginInputSchema.safeParse(raw);
	if (!bodyParsed.success) {
		return c.json({ ok: false, error: "invalid_body" }, 400);
	}

	const workspaceId = c.get("workspaceId");
	const updated = await setPluginEnabled(
		c.env.DB,
		c.env,
		idParsed.data,
		bodyParsed.data.enabled,
		new Date(),
		workspaceId,
	);
	if (!updated) {
		return c.json({ ok: false, error: "plugin_not_found" }, 404);
	}

	return c.json({ plugin: updated });
});
