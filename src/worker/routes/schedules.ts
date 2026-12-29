import { Hono } from "hono";
import {
	CreateScheduleInputSchema,
	RunScheduleInputSchema,
	UpdateScheduleInputSchema,
} from "../../shared/schemas";
import { executeScheduledJob } from "../scheduling/runner";
import {
	createScheduledJob,
	deleteScheduledJob,
	getScheduledJobById,
	listJobRuns,
	listScheduledJobs,
	notifyWorkspaceHub,
	ScheduleValidationError,
	updateScheduledJob,
} from "../scheduling/service";
import type { WorkerAppEnv } from "./session";

export const schedulesRoutes = new Hono<WorkerAppEnv>();

const INVALID_JSON = Symbol("invalid_json");

function handleScheduleError(
	c: { json: (body: unknown, status?: 400 | 404 | 409 | 429 | 500) => Response },
	err: unknown,
): Response {
	if (err instanceof ScheduleValidationError) {
		const status =
			err.status === 400 || err.status === 404 || err.status === 409 || err.status === 429
				? err.status
				: 400;
		return c.json({ ok: false, error: err.code }, status);
	}
	return c.json({ ok: false, error: "internal_error" }, 500);
}

schedulesRoutes.get("/", async (c) => {
	const jobs = await listScheduledJobs(c.env.DB, c.get("workspaceId"));
	return c.json({ ok: true, jobs });
});

schedulesRoutes.post("/", async (c) => {
	const raw = await c.req.json().catch(() => null);
	const parsed = CreateScheduleInputSchema.safeParse(raw);
	if (!parsed.success) {
		return c.json({ ok: false, error: "invalid_body" }, 400);
	}
	const workspaceId = c.get("workspaceId");
	try {
		const job = await createScheduledJob(c.env.DB, workspaceId, parsed.data);
		await notifyWorkspaceHub(c.env, workspaceId);
		return c.json({ ok: true, job }, 201);
	} catch (err) {
		return handleScheduleError(c, err);
	}
});

schedulesRoutes.get("/:id", async (c) => {
	const workspaceId = c.get("workspaceId");
	const jobId = c.req.param("id");
	const job = await getScheduledJobById(c.env.DB, workspaceId, jobId);
	if (!job) {
		return c.json({ ok: false, error: "not_found" }, 404);
	}
	const runs = await listJobRuns(c.env.DB, workspaceId, jobId);
	return c.json({ ok: true, job, runs });
});

schedulesRoutes.patch("/:id", async (c) => {
	const raw = await c.req.json().catch(() => null);
	const parsed = UpdateScheduleInputSchema.safeParse(raw);
	if (!parsed.success) {
		return c.json({ ok: false, error: "invalid_body" }, 400);
	}
	const workspaceId = c.get("workspaceId");
	try {
		const job = await updateScheduledJob(c.env.DB, workspaceId, c.req.param("id"), parsed.data);
		if (!job) {
			return c.json({ ok: false, error: "not_found" }, 404);
		}
		await notifyWorkspaceHub(c.env, workspaceId);
		return c.json({ ok: true, job });
	} catch (err) {
		return handleScheduleError(c, err);
	}
});

schedulesRoutes.delete("/:id", async (c) => {
	const workspaceId = c.get("workspaceId");
	const jobId = c.req.param("id");
	const deleted = await deleteScheduledJob(c.env.DB, workspaceId, jobId);
	if (!deleted) {
		return c.json({ ok: false, error: "not_found" }, 404);
	}
	await notifyWorkspaceHub(c.env, workspaceId);
	return c.json({ ok: true, id: jobId });
});

schedulesRoutes.post("/:id/run", async (c) => {
	const bodyText = await c.req.text();
	let raw: unknown = {};
	if (bodyText.trim().length > 0) {
		try {
			raw = JSON.parse(bodyText);
		} catch {
			raw = INVALID_JSON;
		}
	}
	if (raw === INVALID_JSON) {
		return c.json({ ok: false, error: "invalid_body" }, 400);
	}
	const parsed = RunScheduleInputSchema.safeParse(raw);
	if (!parsed.success) {
		return c.json({ ok: false, error: "invalid_body" }, 400);
	}

	const workspaceId = c.get("workspaceId");
	const jobId = c.req.param("id");
	const dryRun = parsed.data.dryRun === true;

	const result = await executeScheduledJob(c.env, {
		workspaceId,
		jobId,
		triggerType: dryRun ? "dry_run" : "manual",
	});

	if (result.status === "missing") {
		return c.json({ ok: false, error: "not_found" }, 404);
	}

	if (!dryRun) {
		await notifyWorkspaceHub(c.env, workspaceId);
	}

	if (result.status === "failed" && result.errorCode === "DAILY_SCHEDULED_RUN_QUOTA") {
		return c.json({ ok: false, error: result.errorCode, result }, 429);
	}

	return c.json({ ok: true, result });
});
