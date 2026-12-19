import { routeAgentRequest } from "agents";
import { Hono } from "hono";
import { ExecutiveChatAgent } from "./agent/executive-chat-agent";
import { checkDatabaseHealth } from "./db/queries";
import { chatAttachmentsRoutes } from "./routes/chat-attachments";
import { kbRoutes } from "./routes/kb";
import { pluginsRoutes } from "./routes/plugins";
import { workspaceRoutes } from "./routes/workspace";
import { KnowledgeIngestWorkflow } from "./workflows/kb-ingest-workflow";

const app = new Hono<{ Bindings: Env }>();

app.get("/api/health", async (c) => {
	try {
		const dbOk = await checkDatabaseHealth(c.env.DB);
		return c.json(
			{
				ok: dbOk,
				env: c.env.ENVIRONMENT,
				db: dbOk,
			},
			dbOk ? 200 : 503,
		);
	} catch {
		return c.json(
			{
				ok: false,
				env: c.env.ENVIRONMENT,
				db: false,
			},
			503,
		);
	}
});

app.route("/api/plugins", pluginsRoutes);
app.route("/api/workspace", workspaceRoutes);
app.route("/api/kb", kbRoutes);
app.route("/api/chat/attachments", chatAttachmentsRoutes);

app.all("/agents/*", async (c) => {
	const response = await routeAgentRequest(c.req.raw, c.env);
	return response ?? c.json({ error: "agent_not_found" }, 404);
});

export { ExecutiveChatAgent, KnowledgeIngestWorkflow };
export default app;
