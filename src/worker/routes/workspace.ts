import { Hono } from "hono";
import {
	CreateTaskInputSchema,
	CreateUserInputSchema,
	RemoveUserInputSchema,
	TaskPrioritySchema,
	TaskStatusSchema,
	UpdateTaskInputSchema,
	UpdateUserInputSchema,
} from "../../shared/schemas";
import { countAllUsers } from "../db/queries";
import { seedDemoData } from "../db/seed";
import {
	createTask,
	createUser,
	getUserDeletePreview,
	getWorkspaceWorkload,
	listTasks,
	listUsers,
	removeUser,
	softDeleteTask,
	undoAuditAction,
	updateTask,
	updateUser,
	WorkspaceServiceError,
} from "../workspace/service";

export const workspaceRoutes = new Hono<{ Bindings: Env }>();

function handleServiceError(
	c: { json: (body: unknown, status?: 400 | 403 | 404 | 409 | 500) => Response },
	err: unknown,
): Response {
	if (err instanceof WorkspaceServiceError) {
		return c.json({ ok: false, error: err.code }, err.status);
	}
	return c.json({ ok: false, error: "internal_error" }, 500);
}

workspaceRoutes.get("/users", async (c) => {
	const users = await listUsers(c.env.DB);
	return c.json({ users });
});

workspaceRoutes.post("/users", async (c) => {
	const raw = await c.req.json().catch(() => null);
	const parsed = CreateUserInputSchema.safeParse(raw);
	if (!parsed.success) {
		return c.json({ ok: false, error: "invalid_body" }, 400);
	}
	try {
		const result = await createUser(c.env.DB, parsed.data);
		return c.json(result, 201);
	} catch (err) {
		return handleServiceError(c, err);
	}
});

workspaceRoutes.patch("/users/:id", async (c) => {
	const raw = await c.req.json().catch(() => null);
	const parsed = UpdateUserInputSchema.safeParse(raw);
	if (!parsed.success) {
		return c.json({ ok: false, error: "invalid_body" }, 400);
	}
	try {
		const result = await updateUser(c.env.DB, c.req.param("id"), parsed.data);
		return c.json(result);
	} catch (err) {
		return handleServiceError(c, err);
	}
});

workspaceRoutes.get("/users/:id/delete-preview", async (c) => {
	try {
		const preview = await getUserDeletePreview(c.env.DB, c.req.param("id"));
		return c.json(preview);
	} catch (err) {
		return handleServiceError(c, err);
	}
});

workspaceRoutes.post("/users/:id/remove", async (c) => {
	const raw = await c.req.json().catch(() => null);
	const parsed = RemoveUserInputSchema.safeParse(raw);
	if (!parsed.success) {
		return c.json({ ok: false, error: "invalid_body" }, 400);
	}
	try {
		const result = await removeUser(c.env.DB, c.req.param("id"), parsed.data);
		return c.json(result);
	} catch (err) {
		return handleServiceError(c, err);
	}
});

workspaceRoutes.get("/tasks", async (c) => {
	const statusParam = c.req.query("status");
	const priorityParam = c.req.query("priority");
	const assigneeId = c.req.query("assigneeId") || undefined;
	const overdueOnly = c.req.query("overdueOnly") === "true" || c.req.query("overdueOnly") === "1";
	const q = c.req.query("q") || undefined;

	const statusParsed = statusParam ? TaskStatusSchema.safeParse(statusParam) : null;
	if (statusParsed && !statusParsed.success) {
		return c.json({ ok: false, error: "invalid_status_filter" }, 400);
	}
	const priorityParsed = priorityParam ? TaskPrioritySchema.safeParse(priorityParam) : null;
	if (priorityParsed && !priorityParsed.success) {
		return c.json({ ok: false, error: "invalid_priority_filter" }, 400);
	}

	const tasks = await listTasks(c.env.DB, {
		status: statusParsed?.success ? statusParsed.data : undefined,
		priority: priorityParsed?.success ? priorityParsed.data : undefined,
		assigneeId,
		overdueOnly,
		q,
	});
	return c.json({ tasks });
});

workspaceRoutes.post("/tasks", async (c) => {
	const raw = await c.req.json().catch(() => null);
	const parsed = CreateTaskInputSchema.safeParse(raw);
	if (!parsed.success) {
		return c.json({ ok: false, error: "invalid_body" }, 400);
	}
	try {
		const result = await createTask(c.env.DB, parsed.data);
		return c.json(result, 201);
	} catch (err) {
		return handleServiceError(c, err);
	}
});

workspaceRoutes.patch("/tasks/:id", async (c) => {
	const raw = await c.req.json().catch(() => null);
	const parsed = UpdateTaskInputSchema.safeParse(raw);
	if (!parsed.success) {
		return c.json({ ok: false, error: "invalid_body" }, 400);
	}
	try {
		const result = await updateTask(c.env.DB, c.req.param("id"), parsed.data);
		return c.json(result);
	} catch (err) {
		return handleServiceError(c, err);
	}
});

workspaceRoutes.delete("/tasks/:id", async (c) => {
	try {
		const result = await softDeleteTask(c.env.DB, c.req.param("id"));
		return c.json(result);
	} catch (err) {
		return handleServiceError(c, err);
	}
});

workspaceRoutes.get("/workload", async (c) => {
	const workload = await getWorkspaceWorkload(c.env.DB);
	return c.json(workload);
});

workspaceRoutes.post("/undo/:auditId", async (c) => {
	try {
		const result = await undoAuditAction(c.env.DB, c.req.param("auditId"));
		return c.json(result);
	} catch (err) {
		return handleServiceError(c, err);
	}
});

workspaceRoutes.post("/seed", async (c) => {
	const isProd = c.env.ENVIRONMENT === "production";
	const existingCount = await countAllUsers(c.env.DB);
	if (isProd && existingCount > 0) {
		return c.json({ ok: false, error: "seed_forbidden_in_nonempty_prod" }, 403);
	}
	await seedDemoData(c.env.DB);
	return c.json({ ok: true });
});
