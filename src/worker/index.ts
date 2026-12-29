import { routeAgentRequest } from "agents";
import { Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { ExecutiveChatAgent } from "./agent/executive-chat-agent";
import { WorkspaceHubAgent } from "./agent/workspace-hub-agent";
import { handleScheduledCleanup } from "./cleanup/reaper";
import { checkDatabaseHealth, getWorkspaceById, touchWorkspaceIfStale } from "./db/queries";
import type { AppEnv } from "./env";
import { chatAttachmentsRoutes } from "./routes/chat-attachments";
import { inboxRoutes } from "./routes/inbox";
import { kbRoutes } from "./routes/kb";
import { pluginsRoutes } from "./routes/plugins";
import { schedulesRoutes } from "./routes/schedules";
import { sessionRoutes, type WorkerAppEnv } from "./routes/session";
import { workspaceRoutes } from "./routes/workspace";
import { isSameOrigin, validateWebSocketOrigin } from "./security/guards";
import { checkRateLimit, jsonRateLimitResponse } from "./security/rate-limit";
import {
	getClientIp,
	parseAgentRoomName,
	readVerifiedWorkspaceId,
	readVerifiedWorkspaceIdFromRequest,
	resolveSessionSecret,
} from "./security/session";
import { KnowledgeIngestWorkflow } from "./workflows/kb-ingest-workflow";
import { ScheduledJobWorkflow } from "./workflows/scheduled-job-workflow";

const app = new Hono<WorkerAppEnv>();

const JSON_BODY_LIMIT_BYTES = 64 * 1024;
const UPLOAD_BODY_LIMIT_BYTES = 5 * 1024 * 1024;

const jsonBodyLimit = bodyLimit({
	maxSize: JSON_BODY_LIMIT_BYTES,
	onError: (c) => c.json({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413),
});

const uploadBodyLimit = bodyLimit({
	maxSize: UPLOAD_BODY_LIMIT_BYTES,
	onError: (c) => c.json({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413),
});

function jsonErrorResponse(error: string, status: number): Response {
	return new Response(JSON.stringify({ ok: false, error }), {
		status,
		headers: { "content-type": "application/json; charset=utf-8" },
	});
}

// Security headers ONLY on /api/* (NEVER on /agents/* — WS upgrade headers are immutable).
app.use("/api/*", secureHeaders());

// Route-scoped body limits: 5 MiB for multipart uploads, 64 KiB for all other API calls.
app.use("/api/*", (c, next) => {
	const path = new URL(c.req.url).pathname;
	const isUploadRoute =
		c.req.method === "POST" && (path === "/api/kb/documents" || path === "/api/chat/attachments");
	return isUploadRoute ? uploadBodyLimit(c, next) : jsonBodyLimit(c, next);
});

// Same-Origin CSRF guard on mutating /api/* requests when Origin header is present.
app.use("/api/*", async (c, next) => {
	if (c.req.method === "POST" || c.req.method === "PATCH" || c.req.method === "DELETE") {
		const origin = c.req.header("origin") ?? null;
		if (origin !== null && !isSameOrigin(origin, c.req.url)) {
			return c.json({ ok: false, error: "forbidden_origin" }, 403);
		}
	}
	return next();
});

// Layer 1 burst limit across /api/* (excluding public /api/health probe).
app.use("/api/*", async (c, next) => {
	if (new URL(c.req.url).pathname === "/api/health") {
		return next();
	}
	const clientIp = getClientIp(c.req.raw);
	const rl = await checkRateLimit(c.env.RL_API, `ip:${clientIp}`, 60);
	if (!rl.allowed) {
		return jsonRateLimitResponse(rl.retryAfterSec ?? 60);
	}
	c.set("clientIp", clientIp);
	return next();
});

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

app.route("/api/session", sessionRoutes);

const sessionMiddleware: MiddlewareHandler<WorkerAppEnv> = async (c, next) => {
	if (!resolveSessionSecret(c.env)) {
		return c.json({ ok: false, error: "session_misconfigured" }, 503);
	}
	const workspaceId = await readVerifiedWorkspaceId(c, c.env);
	if (!workspaceId) {
		return c.json({ ok: false, error: "session_required" }, 401);
	}
	const ws = await getWorkspaceById(c.env.DB, workspaceId);
	if (!ws || new Date(ws.expiresAt).getTime() <= Date.now()) {
		return c.json({ ok: false, error: "session_required" }, 401);
	}
	c.set("workspaceId", workspaceId);
	c.set("clientIp", getClientIp(c.req.raw));
	try {
		c.executionCtx.waitUntil(touchWorkspaceIfStale(c.env.DB, workspaceId).catch(() => {}));
	} catch {
		// ExecutionContext may be unavailable in direct app.request() unit tests.
	}
	return next();
};

const PROTECTED_API_PREFIXES = [
	"/api/plugins",
	"/api/workspace",
	"/api/kb",
	"/api/chat/attachments",
	"/api/schedules",
	"/api/inbox",
] as const;

app.use("/api/*", async (c, next) => {
	const path = new URL(c.req.url).pathname;
	const isProtected = PROTECTED_API_PREFIXES.some(
		(prefix) => path === prefix || path.startsWith(`${prefix}/`),
	);
	if (!isProtected) {
		return next();
	}
	return sessionMiddleware(c, next);
});

app.route("/api/plugins", pluginsRoutes);
app.route("/api/workspace", workspaceRoutes);
app.route("/api/kb", kbRoutes);
app.route("/api/chat/attachments", chatAttachmentsRoutes);
app.route("/api/schedules", schedulesRoutes);
app.route("/api/inbox", inboxRoutes);

app.all("/agents/*", async (c) => {
	const guardAgent = async (
		req: Request,
		route: { className: string; name: string },
	): Promise<Request | Response> => {
		const isWsUpgrade = req.headers.get("upgrade")?.toLowerCase() === "websocket";
		if (isWsUpgrade) {
			const originCheck = validateWebSocketOrigin(req);
			if (!originCheck.ok) {
				return jsonErrorResponse(originCheck.reason, 403);
			}
		} else if (
			req.method === "POST" ||
			req.method === "PATCH" ||
			req.method === "DELETE" ||
			req.method === "PUT"
		) {
			const origin = req.headers.get("origin");
			if (origin !== null && !isSameOrigin(origin, req.url)) {
				return jsonErrorResponse("forbidden_origin", 403);
			}
		}
		if (route.className !== "ExecutiveChatAgent" && route.className !== "WorkspaceHubAgent") {
			return jsonErrorResponse("agent_not_found", 404);
		}
		if (!resolveSessionSecret(c.env)) {
			return jsonErrorResponse("session_misconfigured", 503);
		}
		const workspaceId = await readVerifiedWorkspaceIdFromRequest(req, c.env);
		if (!workspaceId) {
			return jsonErrorResponse("session_required", 401);
		}
		const ws = await getWorkspaceById(c.env.DB, workspaceId);
		if (!ws || new Date(ws.expiresAt).getTime() <= Date.now()) {
			return jsonErrorResponse("session_required", 401);
		}
		if (route.className === "ExecutiveChatAgent") {
			const parsed = parseAgentRoomName(route.name);
			if (!parsed || parsed.workspaceId !== workspaceId) {
				return jsonErrorResponse("forbidden_room", 403);
			}
		} else if (route.name !== workspaceId) {
			return jsonErrorResponse("forbidden_room", 403);
		}
		const clientIp = getClientIp(req);
		const rl = await checkRateLimit(c.env.RL_API, `ip:${clientIp}`, 60);
		if (!rl.allowed) {
			return jsonRateLimitResponse(rl.retryAfterSec ?? 60);
		}
		const headers = new Headers(req.headers);
		headers.delete("x-verified-workspace-id");
		headers.delete("x-client-ip");
		headers.set("x-verified-workspace-id", workspaceId);
		headers.set("x-client-ip", clientIp);
		return new Request(req, { headers });
	};

	const response = await routeAgentRequest(c.req.raw, c.env, {
		onBeforeConnect: guardAgent,
		onBeforeRequest: guardAgent,
	});
	return response ?? c.json({ ok: false, error: "agent_not_found" }, 404);
});

export { ExecutiveChatAgent, KnowledgeIngestWorkflow, ScheduledJobWorkflow, WorkspaceHubAgent };
export default {
	fetch: app.fetch,
	async scheduled(controller, env) {
		await handleScheduledCleanup(controller, env);
	},
} satisfies ExportedHandler<AppEnv>;
