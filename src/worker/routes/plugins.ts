import { Hono } from "hono";
import { listPluginsWithState, setPluginEnabled } from "../../plugins/registry";
import { PluginIdSchema, TogglePluginInputSchema } from "../../shared/schemas";

export const pluginsRoutes = new Hono<{ Bindings: Env }>();

pluginsRoutes.get("/", async (c) => {
	const plugins = await listPluginsWithState(c.env.DB, c.env);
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

	const updated = await setPluginEnabled(c.env.DB, c.env, idParsed.data, bodyParsed.data.enabled);
	if (!updated) {
		return c.json({ ok: false, error: "plugin_not_found" }, 404);
	}

	return c.json({ plugin: updated });
});
