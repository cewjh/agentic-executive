import { Hono } from "hono";
import {
	MAX_DAILY_CHAT_TURNS,
	MAX_DAILY_KB_UPLOADS,
	WORKSPACE_TTL_HOURS,
} from "../../shared/constants";
import { ResetSessionInputSchema } from "../../shared/schemas";
import type { SessionInfo } from "../../shared/types";
import { purgeWorkspace } from "../cleanup/reaper";
import {
	buildWorkspaceLimits,
	getNextUtcMidnightIso,
	getUtcDayString,
	getWorkspaceById,
	getWorkspaceUsage,
	touchWorkspaceIfStale,
} from "../db/queries";
import { seedDemoData } from "../db/seed";
import type { AppEnv } from "../env";
import { checkRateLimit, jsonRateLimitResponse } from "../security/rate-limit";
import {
	generateWorkspaceId,
	getClientIp,
	readVerifiedWorkspaceId,
	resolveSessionSecret,
	writeSignedWorkspaceCookie,
} from "../security/session";

export type WorkerAppEnv = {
	Bindings: AppEnv;
	Variables: {
		workspaceId: string;
		clientIp: string;
	};
};

const MS_PER_HOUR = 3_600_000;

function buildFreshSessionInfo(workspaceId: string, now: Date): SessionInfo {
	const createdAt = now.toISOString();
	const expiresAt = new Date(now.getTime() + WORKSPACE_TTL_HOURS * MS_PER_HOUR).toISOString();
	return {
		workspaceId,
		createdAt,
		expiresAt,
		quota: {
			day: getUtcDayString(now),
			chatTurnsUsed: 0,
			chatTurnsLimit: MAX_DAILY_CHAT_TURNS,
			kbUploadsUsed: 0,
			kbUploadsLimit: MAX_DAILY_KB_UPLOADS,
			resetAt: getNextUtcMidnightIso(now),
		},
		limits: buildWorkspaceLimits(),
		isNew: true,
	};
}

export const sessionRoutes = new Hono<{ Bindings: AppEnv }>();

sessionRoutes.get("/", async (c) => {
	if (!resolveSessionSecret(c.env)) {
		return c.json({ ok: false, error: "session_misconfigured" }, 503);
	}

	const now = new Date();
	const nowIso = now.toISOString();
	const existingId = await readVerifiedWorkspaceId(c, c.env);
	if (existingId) {
		const workspace = await getWorkspaceById(c.env.DB, existingId);
		if (workspace && workspace.expiresAt > nowIso) {
			await touchWorkspaceIfStale(c.env.DB, existingId, now).catch(() => {});
			const quota = await getWorkspaceUsage(c.env.DB, existingId, now);
			const payload: SessionInfo = {
				workspaceId: workspace.id,
				createdAt: workspace.createdAt,
				expiresAt: workspace.expiresAt,
				quota,
				limits: buildWorkspaceLimits(),
				isNew: false,
			};
			return c.json(payload, 200);
		}
	}

	const clientIp = getClientIp(c.req.raw);
	const rl = await checkRateLimit(c.env.RL_SESSION, `ip:${clientIp}`, 60);
	if (!rl.allowed) {
		return jsonRateLimitResponse(rl.retryAfterSec ?? 60);
	}

	const workspaceId = generateWorkspaceId();
	await seedDemoData(c.env.DB, workspaceId, now);
	await writeSignedWorkspaceCookie(c, c.env, workspaceId);
	return c.json(buildFreshSessionInfo(workspaceId, now), 200);
});

sessionRoutes.post("/reset", async (c) => {
	if (!resolveSessionSecret(c.env)) {
		return c.json({ ok: false, error: "session_misconfigured" }, 503);
	}

	const clientIp = getClientIp(c.req.raw);
	const rl = await checkRateLimit(c.env.RL_SESSION, `ip:${clientIp}`, 60);
	if (!rl.allowed) {
		return jsonRateLimitResponse(rl.retryAfterSec ?? 60);
	}

	let threadIds: string[] | undefined;
	const rawText = await c.req.text();
	if (rawText.trim().length > 0) {
		let parsedJson: unknown;
		try {
			parsedJson = JSON.parse(rawText);
		} catch {
			return c.json({ ok: false, error: "invalid_body" }, 400);
		}
		const parsed = ResetSessionInputSchema.safeParse(parsedJson);
		if (!parsed.success) {
			return c.json({ ok: false, error: "invalid_body" }, 400);
		}
		threadIds = parsed.data.threadIds;
	}

	const existingId = await readVerifiedWorkspaceId(c, c.env);
	if (existingId) {
		try {
			await purgeWorkspace(c.env, existingId, { threadIds });
		} catch (err) {
			console.warn("[session/reset] purge failed for workspace", existingId, err);
		}
	}

	const now = new Date();
	const newWorkspaceId = generateWorkspaceId();
	await seedDemoData(c.env.DB, newWorkspaceId, now);
	await writeSignedWorkspaceCookie(c, c.env, newWorkspaceId);
	return c.json(buildFreshSessionInfo(newWorkspaceId, now), 200);
});
