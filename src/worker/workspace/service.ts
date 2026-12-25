import type { z } from "zod";
import {
	DEFAULT_WORKSPACE_ID,
	MAX_WORKSPACE_TASKS,
	MAX_WORKSPACE_USERS,
} from "../../shared/constants";
import type {
	CreateTaskInputSchema,
	CreateUserInputSchema,
	RemoveUserInputSchema,
	UpdateTaskInputSchema,
	UpdateUserInputSchema,
} from "../../shared/schemas";
import type {
	BulkRemoveMemberPreviewItem,
	BulkRemoveUsersPreview,
	BulkTaskUpdateItem,
	DeleteUserPreview,
	MemberWorkload,
	RecordState,
	Task,
	TaskPriority,
	TaskStatus,
	TaskWithDerived,
	UndoResponse,
	User,
	UserStatus,
	WorkloadResponse,
	WorkspaceMemberSummary,
} from "../../shared/types";
import {
	computeMemberWorkload,
	getDaysOverdue,
	getTodayUtcISO,
	isTaskOverdue,
} from "../../shared/workload";

export class WorkspaceServiceError extends Error {
	constructor(
		public readonly status: 400 | 403 | 404 | 409,
		public readonly code: string,
	) {
		super(code);
	}
}

interface UserRow {
	id: string;
	name: string;
	email: string;
	role: string;
	department: string;
	weekly_capacity_hours: number;
	avatar_initials: string;
	status: UserStatus;
	created_at: string;
	updated_at: string;
}

interface TaskRow {
	id: string;
	key: string;
	title: string;
	description: string;
	status: TaskStatus;
	priority: TaskPriority;
	assignee_id: string | null;
	estimated_hours: number;
	due_date: string | null;
	record_state: RecordState;
	created_at: string;
	updated_at: string;
}

interface AuditRow {
	id: string;
	entity_type: string;
	entity_id: string;
	action: string;
	previous_state_json: string | null;
	new_state_json: string | null;
	undone_at: string | null;
}

function mapUser(row: UserRow): User {
	return {
		id: row.id,
		name: row.name,
		email: row.email,
		role: row.role,
		department: row.department,
		weeklyCapacityHours: row.weekly_capacity_hours,
		avatarInitials: row.avatar_initials,
		status: row.status,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

function mapTask(row: TaskRow): Task {
	return {
		id: row.id,
		key: row.key,
		title: row.title,
		description: row.description,
		status: row.status,
		priority: row.priority,
		assigneeId: row.assignee_id,
		estimatedHours: row.estimated_hours,
		dueDate: row.due_date,
		recordState: row.record_state,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

function enrichTask(task: Task, todayISO: string): TaskWithDerived {
	return {
		...task,
		isOverdue: isTaskOverdue(task, todayISO),
		daysOverdue: getDaysOverdue(task, todayISO),
	};
}

function deriveInitials(name: string): string {
	const parts = name.trim().split(/\s+/).filter(Boolean);
	if (parts.length === 0) return "??";
	const first = parts[0]?.[0] ?? "";
	const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
	return `${first}${last}`.toLocaleUpperCase("tr-TR").slice(0, 2) || "??";
}

function makeId(prefix: string): string {
	return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

function isUniqueConstraintError(err: unknown): boolean {
	return err instanceof Error && err.message.includes("UNIQUE constraint failed");
}

function isBusyError(err: unknown): boolean {
	return (
		err instanceof Error &&
		(err.message.includes("SQLITE_BUSY") || err.message.includes("database is locked"))
	);
}

function sleepMs(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeFallbackTaskKey(): string {
	return `TSK-${crypto.randomUUID().slice(0, 6).toLocaleUpperCase("en-US")}`;
}

async function countActiveTasks(db: D1Database, workspaceId: string): Promise<number> {
	const row = await db
		.prepare(
			"SELECT COUNT(*) AS count FROM tasks WHERE workspace_id = ? AND record_state = 'active'",
		)
		.bind(workspaceId)
		.first<{ count: number }>();
	return row?.count ?? 0;
}

async function countActiveUsersInWorkspace(db: D1Database, workspaceId: string): Promise<number> {
	const row = await db
		.prepare("SELECT COUNT(*) AS count FROM users WHERE workspace_id = ? AND status = 'active'")
		.bind(workspaceId)
		.first<{ count: number }>();
	return row?.count ?? 0;
}

async function allocateTaskKeys(
	db: D1Database,
	count: number,
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<string[]> {
	if (count <= 0) return [];
	const counterName = `task_key:${workspaceId}`;
	for (let attempt = 0; attempt < 3; attempt++) {
		try {
			const row = await db
				.prepare(
					`INSERT INTO counters (name, value) VALUES (?, 100 + ?)
					 ON CONFLICT(name) DO UPDATE SET value = value + ?
					 RETURNING value`,
				)
				.bind(counterName, count, count)
				.first<{ value: number }>();
			if (!row || typeof row.value !== "number") {
				throw new Error("counter_allocation_failed");
			}
			const end = row.value;
			const start = end - count + 1;
			return Array.from({ length: count }, (_, i) => `TSK-${start + i}`);
		} catch (err) {
			if (isBusyError(err) && attempt < 2) {
				await sleepMs(15 * (attempt + 1) + Math.floor(Math.random() * 20));
				continue;
			}
			throw err;
		}
	}
	throw new Error("counter_allocation_failed");
}

export async function listUsers(
	db: D1Database,
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<User[]> {
	const res = await db
		.prepare(
			"SELECT id, name, email, role, department, weekly_capacity_hours, avatar_initials, status, created_at, updated_at FROM users WHERE workspace_id = ? AND status = 'active' ORDER BY name ASC LIMIT 200",
		)
		.bind(workspaceId)
		.all<UserRow>();
	return res.results.map(mapUser);
}

export async function getMemberStatusSummary(
	db: D1Database,
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<WorkspaceMemberSummary> {
	const res = await db
		.prepare("SELECT status, COUNT(*) AS count FROM users WHERE workspace_id = ? GROUP BY status")
		.bind(workspaceId)
		.all<{ status: UserStatus; count: number }>();

	let activeUsers = 0;
	let archivedUsers = 0;
	let deletedUsers = 0;
	for (const row of res.results) {
		const count = Number(row.count ?? 0);
		if (row.status === "active") activeUsers += count;
		else if (row.status === "archived") archivedUsers += count;
		else if (row.status === "deleted") deletedUsers += count;
	}

	return {
		totalUsers: activeUsers + archivedUsers + deletedUsers,
		activeUsers,
		archivedUsers,
		deletedUsers,
		maxActiveUsers: MAX_WORKSPACE_USERS,
		remainingUserCapacity: Math.max(0, MAX_WORKSPACE_USERS - activeUsers),
	};
}

export async function createUsersBulk(
	db: D1Database,
	items: ReadonlyArray<z.infer<typeof CreateUserInputSchema>>,
	now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<{ createdCount: number; users: User[]; auditIds: string[] }> {
	if (items.length === 0) {
		return { createdCount: 0, users: [], auditIds: [] };
	}

	const activeCount = await countActiveUsersInWorkspace(db, workspaceId);
	if (activeCount + items.length > MAX_WORKSPACE_USERS) {
		throw new WorkspaceServiceError(409, "WORKSPACE_USER_LIMIT_REACHED");
	}

	const normalizedEmails: string[] = [];
	const seenEmails = new Set<string>();
	for (const item of items) {
		const normalizedEmail = item.email.trim().toLowerCase();
		if (seenEmails.has(normalizedEmail)) {
			throw new WorkspaceServiceError(409, "email_already_exists");
		}
		seenEmails.add(normalizedEmail);
		normalizedEmails.push(normalizedEmail);
	}

	const placeholders = normalizedEmails.map(() => "?").join(", ");
	const existing = await db
		.prepare(
			`SELECT lower(email) AS email FROM users WHERE workspace_id = ? AND lower(email) IN (${placeholders}) LIMIT 1`,
		)
		.bind(workspaceId, ...normalizedEmails)
		.first<{ email: string }>();
	if (existing) {
		throw new WorkspaceServiceError(409, "email_already_exists");
	}

	const ts = now.toISOString();
	const users: User[] = [];
	const auditIds: string[] = [];
	const stmts: D1PreparedStatement[] = [];

	for (let i = 0; i < items.length; i += 1) {
		const item = items[i];
		const normalizedEmail = normalizedEmails[i];
		if (!item || !normalizedEmail) continue;
		const id = makeId("u");
		const user: User = {
			id,
			name: item.name,
			email: normalizedEmail,
			role: item.role,
			department: item.department,
			weeklyCapacityHours: item.weeklyCapacityHours,
			avatarInitials: deriveInitials(item.name),
			status: "active",
			createdAt: ts,
			updatedAt: ts,
		};
		const auditId = makeId("aud");
		users.push(user);
		auditIds.push(auditId);

		stmts.push(
			db
				.prepare(
					`INSERT INTO users (id, workspace_id, name, email, role, department, weekly_capacity_hours, avatar_initials, status, created_at, updated_at)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
				)
				.bind(
					user.id,
					workspaceId,
					user.name,
					user.email,
					user.role,
					user.department,
					user.weeklyCapacityHours,
					user.avatarInitials,
					ts,
					ts,
				),
			db
				.prepare(
					`INSERT INTO audit_actions (id, workspace_id, entity_type, entity_id, action, previous_state_json, new_state_json, undone_at, summary_code, summary_params_json, created_at)
					 VALUES (?, ?, 'user', ?, 'user_create', NULL, ?, NULL, 'team_created_toast', ?, ?)`,
				)
				.bind(
					auditId,
					workspaceId,
					user.id,
					JSON.stringify(user),
					JSON.stringify({ name: user.name }),
					ts,
				),
		);
	}

	try {
		await db.batch(stmts);
	} catch (err) {
		if (isUniqueConstraintError(err)) {
			throw new WorkspaceServiceError(409, "email_already_exists");
		}
		throw err;
	}
	return { createdCount: users.length, users, auditIds };
}

export async function updateTasksBulk(
	db: D1Database,
	updates: readonly BulkTaskUpdateItem[],
	now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<{ updatedCount: number; tasks: TaskWithDerived[]; auditIds: string[] }> {
	const updated: TaskWithDerived[] = [];
	const auditIds: string[] = [];
	for (const item of updates) {
		const patch: z.infer<typeof UpdateTaskInputSchema> = {};
		if (item.status !== undefined) patch.status = item.status;
		if (item.priority !== undefined) patch.priority = item.priority;
		if (item.assigneeId !== undefined) patch.assigneeId = item.assigneeId;
		const res = await updateTask(db, item.taskId, patch, now, workspaceId);
		updated.push(res.task);
		auditIds.push(res.auditId);
	}
	return { updatedCount: updated.length, tasks: updated, auditIds };
}

export async function getUserById(
	db: D1Database,
	id: string,
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<User | null> {
	const row = await db
		.prepare(
			"SELECT id, name, email, role, department, weekly_capacity_hours, avatar_initials, status, created_at, updated_at FROM users WHERE id = ? AND workspace_id = ?",
		)
		.bind(id, workspaceId)
		.first<UserRow>();
	return row ? mapUser(row) : null;
}

export async function createUser(
	db: D1Database,
	input: z.infer<typeof CreateUserInputSchema>,
	now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<{ user: User; auditId: string }> {
	const normalizedEmail = input.email.trim().toLowerCase();
	const existing = await db
		.prepare("SELECT id FROM users WHERE workspace_id = ? AND lower(email) = ?")
		.bind(workspaceId, normalizedEmail)
		.first<{ id: string }>();
	if (existing) {
		throw new WorkspaceServiceError(409, "email_already_exists");
	}

	const activeCount = await countActiveUsersInWorkspace(db, workspaceId);
	if (activeCount >= MAX_WORKSPACE_USERS) {
		throw new WorkspaceServiceError(409, "WORKSPACE_USER_LIMIT_REACHED");
	}

	const id = makeId("u");
	const ts = now.toISOString();
	const user: User = {
		id,
		name: input.name,
		email: normalizedEmail,
		role: input.role,
		department: input.department,
		weeklyCapacityHours: input.weeklyCapacityHours,
		avatarInitials: deriveInitials(input.name),
		status: "active",
		createdAt: ts,
		updatedAt: ts,
	};
	const auditId = makeId("aud");

	await db.batch([
		db
			.prepare(
				`INSERT INTO users (id, workspace_id, name, email, role, department, weekly_capacity_hours, avatar_initials, status, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
			)
			.bind(
				user.id,
				workspaceId,
				user.name,
				user.email,
				user.role,
				user.department,
				user.weeklyCapacityHours,
				user.avatarInitials,
				ts,
				ts,
			),
		db
			.prepare(
				`INSERT INTO audit_actions (id, workspace_id, entity_type, entity_id, action, previous_state_json, new_state_json, undone_at, summary_code, summary_params_json, created_at)
				 VALUES (?, ?, 'user', ?, 'user_create', NULL, ?, NULL, 'team_created_toast', ?, ?)`,
			)
			.bind(
				auditId,
				workspaceId,
				user.id,
				JSON.stringify(user),
				JSON.stringify({ name: user.name }),
				ts,
			),
	]);

	return { user, auditId };
}

export async function updateUser(
	db: D1Database,
	id: string,
	input: z.infer<typeof UpdateUserInputSchema>,
	now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<{ user: User; auditId: string }> {
	const prev = await getUserById(db, id, workspaceId);
	if (prev?.status !== "active") {
		throw new WorkspaceServiceError(404, "user_not_found");
	}

	const nextEmail = input.email ? input.email.trim().toLowerCase() : prev.email;
	if (nextEmail !== prev.email) {
		const dup = await db
			.prepare("SELECT id FROM users WHERE workspace_id = ? AND lower(email) = ? AND id != ?")
			.bind(workspaceId, nextEmail, id)
			.first<{ id: string }>();
		if (dup) {
			throw new WorkspaceServiceError(409, "email_already_exists");
		}
	}

	const ts = now.toISOString();
	const nextName = input.name ?? prev.name;
	const updated: User = {
		...prev,
		name: nextName,
		email: nextEmail,
		role: input.role ?? prev.role,
		department: input.department ?? prev.department,
		weeklyCapacityHours: input.weeklyCapacityHours ?? prev.weeklyCapacityHours,
		avatarInitials: input.name ? deriveInitials(nextName) : prev.avatarInitials,
		updatedAt: ts,
	};
	const auditId = makeId("aud");

	await db.batch([
		db
			.prepare(
				`UPDATE users SET name = ?, email = ?, role = ?, department = ?, weekly_capacity_hours = ?, avatar_initials = ?, updated_at = ?
				 WHERE id = ? AND workspace_id = ?`,
			)
			.bind(
				updated.name,
				updated.email,
				updated.role,
				updated.department,
				updated.weeklyCapacityHours,
				updated.avatarInitials,
				ts,
				id,
				workspaceId,
			),
		db
			.prepare(
				`INSERT INTO audit_actions (id, workspace_id, entity_type, entity_id, action, previous_state_json, new_state_json, undone_at, summary_code, summary_params_json, created_at)
				 VALUES (?, ?, 'user', ?, 'user_update', ?, ?, NULL, 'team_updated_toast', ?, ?)`,
			)
			.bind(
				auditId,
				workspaceId,
				id,
				JSON.stringify(prev),
				JSON.stringify(updated),
				JSON.stringify({ name: updated.name }),
				ts,
			),
	]);

	return { user: updated, auditId };
}

export interface TaskFilters {
	status?: TaskStatus;
	priority?: TaskPriority;
	assigneeId?: string;
	overdueOnly?: boolean;
	q?: string;
}

export async function listTasks(
	db: D1Database,
	filters: TaskFilters = {},
	now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<TaskWithDerived[]> {
	const clauses: string[] = ["workspace_id = ?", "record_state = 'active'"];
	const params: Array<string | number> = [workspaceId];

	if (filters.status) {
		clauses.push("status = ?");
		params.push(filters.status);
	}
	if (filters.priority) {
		clauses.push("priority = ?");
		params.push(filters.priority);
	}
	if (filters.assigneeId) {
		clauses.push("assignee_id = ?");
		params.push(filters.assigneeId);
	}
	let qNeedle: string | null = null;
	if (filters.q?.trim()) {
		qNeedle = filters.q.trim().toLocaleLowerCase("tr-TR");
	}

	const sql = `SELECT id, key, title, description, status, priority, assignee_id, estimated_hours, due_date, record_state, created_at, updated_at
	             FROM tasks
	             WHERE ${clauses.join(" AND ")}
	             ORDER BY CASE priority WHEN 'p0' THEN 0 WHEN 'p1' THEN 1 WHEN 'p2' THEN 2 ELSE 3 END ASC,
	                      due_date IS NULL ASC,
	                      due_date ASC,
	                      updated_at DESC
	             LIMIT 500`;

	const res = await db
		.prepare(sql)
		.bind(...params)
		.all<TaskRow>();
	const todayISO = getTodayUtcISO(now);
	let enriched = res.results.map((r) => enrichTask(mapTask(r), todayISO));
	if (qNeedle) {
		const needle = qNeedle;
		enriched = enriched.filter((t) =>
			`${t.key} ${t.title} ${t.description}`.toLocaleLowerCase("tr-TR").includes(needle),
		);
	}
	return filters.overdueOnly ? enriched.filter((t) => t.isOverdue) : enriched;
}

export async function getTaskById(
	db: D1Database,
	id: string,
	_now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<Task | null> {
	const row = await db
		.prepare(
			"SELECT id, key, title, description, status, priority, assignee_id, estimated_hours, due_date, record_state, created_at, updated_at FROM tasks WHERE id = ? AND workspace_id = ?",
		)
		.bind(id, workspaceId)
		.first<TaskRow>();
	return row ? mapTask(row) : null;
}

export async function createTask(
	db: D1Database,
	input: z.infer<typeof CreateTaskInputSchema>,
	now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<{ task: TaskWithDerived; auditId: string }> {
	const activeTaskCount = await countActiveTasks(db, workspaceId);
	if (activeTaskCount >= MAX_WORKSPACE_TASKS) {
		throw new WorkspaceServiceError(409, "WORKSPACE_TASK_LIMIT_REACHED");
	}

	if (input.assigneeId) {
		const assignee = await getUserById(db, input.assigneeId, workspaceId);
		if (assignee?.status !== "active") {
			throw new WorkspaceServiceError(400, "invalid_assignee");
		}
	}

	const explicitKey = input.key ? input.key.toLocaleUpperCase("en-US") : null;
	const ts = now.toISOString();

	for (let attempt = 0; attempt <= 4; attempt++) {
		const id = makeId("t");
		const key =
			explicitKey ??
			(attempt < 4
				? ((await allocateTaskKeys(db, 1, workspaceId))[0] ?? makeFallbackTaskKey())
				: makeFallbackTaskKey());
		const task: Task = {
			id,
			key,
			title: input.title,
			description: input.description,
			status: input.status,
			priority: input.priority,
			assigneeId: input.assigneeId,
			estimatedHours: input.estimatedHours,
			dueDate: input.dueDate,
			recordState: "active",
			createdAt: ts,
			updatedAt: ts,
		};
		const auditId = makeId("aud");

		try {
			await db.batch([
				db
					.prepare(
						`INSERT INTO tasks (id, workspace_id, key, title, description, status, priority, assignee_id, estimated_hours, due_date, record_state, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
					)
					.bind(
						task.id,
						workspaceId,
						task.key,
						task.title,
						task.description,
						task.status,
						task.priority,
						task.assigneeId,
						task.estimatedHours,
						task.dueDate,
						ts,
						ts,
					),
				db
					.prepare(
						`INSERT INTO audit_actions (id, workspace_id, entity_type, entity_id, action, previous_state_json, new_state_json, undone_at, summary_code, summary_params_json, created_at)
				 VALUES (?, ?, 'task', ?, 'task_create', NULL, ?, NULL, 'task_created_toast', ?, ?)`,
					)
					.bind(
						auditId,
						workspaceId,
						task.id,
						JSON.stringify(task),
						JSON.stringify({ key: task.key }),
						ts,
					),
			]);
			return { task: enrichTask(task, getTodayUtcISO(now)), auditId };
		} catch (err) {
			if (isUniqueConstraintError(err)) {
				if (explicitKey || attempt >= 4) {
					throw new WorkspaceServiceError(409, "key_already_exists");
				}
				continue;
			}
			if (isBusyError(err) && attempt < 4) {
				await sleepMs(15 * (attempt + 1) + Math.floor(Math.random() * 20));
				continue;
			}
			throw err;
		}
	}

	throw new WorkspaceServiceError(409, "key_already_exists");
}

export async function createTasksBulk(
	db: D1Database,
	items: ReadonlyArray<z.infer<typeof CreateTaskInputSchema>>,
	now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<{ createdCount: number; tasks: TaskWithDerived[]; auditIds: string[] }> {
	if (items.length === 0) {
		return { createdCount: 0, tasks: [], auditIds: [] };
	}

	const currentActive = await countActiveTasks(db, workspaceId);
	if (currentActive + items.length > MAX_WORKSPACE_TASKS) {
		throw new WorkspaceServiceError(409, "WORKSPACE_TASK_LIMIT_REACHED");
	}

	const explicitKeys: string[] = [];
	const seenExplicit = new Set<string>();
	for (const item of items) {
		if (item.key) {
			const normalized = item.key.toLocaleUpperCase("en-US");
			if (seenExplicit.has(normalized)) {
				throw new WorkspaceServiceError(409, "key_already_exists");
			}
			seenExplicit.add(normalized);
			explicitKeys.push(normalized);
		}
	}

	const uniqueAssigneeIds = [
		...new Set(items.map((item) => item.assigneeId).filter((uid): uid is string => uid !== null)),
	];
	if (uniqueAssigneeIds.length > 0) {
		const assignees = await Promise.all(
			uniqueAssigneeIds.map((uid) => getUserById(db, uid, workspaceId)),
		);
		if (assignees.some((u) => u?.status !== "active")) {
			throw new WorkspaceServiceError(400, "invalid_assignee");
		}
	}

	const autoCount = items.filter((item) => !item.key).length;
	const ts = now.toISOString();
	const todayISO = getTodayUtcISO(now);

	for (let attempt = 0; attempt <= 4; attempt++) {
		const autoKeys =
			autoCount > 0
				? attempt < 4
					? await allocateTaskKeys(db, autoCount, workspaceId)
					: Array.from({ length: autoCount }, () => makeFallbackTaskKey())
				: [];

		let autoIdx = 0;
		const tasks: Task[] = [];
		const auditIds: string[] = [];
		const stmts: D1PreparedStatement[] = [];

		for (const item of items) {
			const id = makeId("t");
			const key = item.key
				? item.key.toLocaleUpperCase("en-US")
				: (autoKeys[autoIdx++] ?? makeFallbackTaskKey());
			const task: Task = {
				id,
				key,
				title: item.title,
				description: item.description,
				status: item.status,
				priority: item.priority,
				assigneeId: item.assigneeId,
				estimatedHours: item.estimatedHours,
				dueDate: item.dueDate,
				recordState: "active",
				createdAt: ts,
				updatedAt: ts,
			};
			const auditId = makeId("aud");
			tasks.push(task);
			auditIds.push(auditId);

			stmts.push(
				db
					.prepare(
						`INSERT INTO tasks (id, workspace_id, key, title, description, status, priority, assignee_id, estimated_hours, due_date, record_state, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
					)
					.bind(
						task.id,
						workspaceId,
						task.key,
						task.title,
						task.description,
						task.status,
						task.priority,
						task.assigneeId,
						task.estimatedHours,
						task.dueDate,
						ts,
						ts,
					),
				db
					.prepare(
						`INSERT INTO audit_actions (id, workspace_id, entity_type, entity_id, action, previous_state_json, new_state_json, undone_at, summary_code, summary_params_json, created_at)
				 VALUES (?, ?, 'task', ?, 'task_create', NULL, ?, NULL, 'task_created_toast', ?, ?)`,
					)
					.bind(
						auditId,
						workspaceId,
						task.id,
						JSON.stringify(task),
						JSON.stringify({ key: task.key }),
						ts,
					),
			);
		}

		try {
			await db.batch(stmts);
			return {
				createdCount: tasks.length,
				tasks: tasks.map((t) => enrichTask(t, todayISO)),
				auditIds,
			};
		} catch (err) {
			if (isUniqueConstraintError(err)) {
				if (autoCount === 0) {
					throw new WorkspaceServiceError(409, "key_already_exists");
				}
				if (explicitKeys.length > 0) {
					const placeholders = explicitKeys.map(() => "?").join(", ");
					const clash = await db
						.prepare(
							`SELECT key FROM tasks WHERE workspace_id = ? AND key IN (${placeholders}) LIMIT 1`,
						)
						.bind(workspaceId, ...explicitKeys)
						.first<{ key: string }>();
					if (clash) {
						throw new WorkspaceServiceError(409, "key_already_exists");
					}
				}
				if (attempt < 4) {
					continue;
				}
				throw new WorkspaceServiceError(409, "key_already_exists");
			}
			if (isBusyError(err) && attempt < 4) {
				await sleepMs(15 * (attempt + 1) + Math.floor(Math.random() * 20));
				continue;
			}
			throw err;
		}
	}

	throw new WorkspaceServiceError(409, "key_already_exists");
}

export async function updateTask(
	db: D1Database,
	id: string,
	input: z.infer<typeof UpdateTaskInputSchema>,
	now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<{ task: TaskWithDerived; auditId: string }> {
	const prev = await getTaskById(db, id, now, workspaceId);
	if (prev?.recordState !== "active") {
		throw new WorkspaceServiceError(404, "task_not_found");
	}
	if (input.assigneeId !== undefined && input.assigneeId !== null) {
		const assignee = await getUserById(db, input.assigneeId, workspaceId);
		if (assignee?.status !== "active") {
			throw new WorkspaceServiceError(400, "invalid_assignee");
		}
	}

	const ts = now.toISOString();
	const updated: Task = {
		...prev,
		title: input.title ?? prev.title,
		description: input.description ?? prev.description,
		status: input.status ?? prev.status,
		priority: input.priority ?? prev.priority,
		assigneeId: input.assigneeId !== undefined ? input.assigneeId : prev.assigneeId,
		estimatedHours: input.estimatedHours ?? prev.estimatedHours,
		dueDate: input.dueDate !== undefined ? input.dueDate : prev.dueDate,
		updatedAt: ts,
	};
	const auditId = makeId("aud");

	await db.batch([
		db
			.prepare(
				`UPDATE tasks SET title = ?, description = ?, status = ?, priority = ?, assignee_id = ?, estimated_hours = ?, due_date = ?, updated_at = ?
				 WHERE id = ? AND workspace_id = ?`,
			)
			.bind(
				updated.title,
				updated.description,
				updated.status,
				updated.priority,
				updated.assigneeId,
				updated.estimatedHours,
				updated.dueDate,
				ts,
				id,
				workspaceId,
			),
		db
			.prepare(
				`INSERT INTO audit_actions (id, workspace_id, entity_type, entity_id, action, previous_state_json, new_state_json, undone_at, summary_code, summary_params_json, created_at)
				 VALUES (?, ?, 'task', ?, 'task_update', ?, ?, NULL, 'task_updated_toast', ?, ?)`,
			)
			.bind(
				auditId,
				workspaceId,
				id,
				JSON.stringify(prev),
				JSON.stringify(updated),
				JSON.stringify({ key: updated.key }),
				ts,
			),
	]);

	return { task: enrichTask(updated, getTodayUtcISO(now)), auditId };
}

export async function softDeleteTask(
	db: D1Database,
	id: string,
	now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<{ task: Task; auditId: string }> {
	const prev = await getTaskById(db, id, now, workspaceId);
	if (prev?.recordState !== "active") {
		throw new WorkspaceServiceError(404, "task_not_found");
	}

	const ts = now.toISOString();
	const deleted: Task = { ...prev, recordState: "deleted", updatedAt: ts };
	const auditId = makeId("aud");

	await db.batch([
		db
			.prepare(
				"UPDATE tasks SET record_state = 'deleted', updated_at = ? WHERE id = ? AND workspace_id = ?",
			)
			.bind(ts, id, workspaceId),
		db
			.prepare(
				`INSERT INTO audit_actions (id, workspace_id, entity_type, entity_id, action, previous_state_json, new_state_json, undone_at, summary_code, summary_params_json, created_at)
				 VALUES (?, ?, 'task', ?, 'task_delete', ?, ?, NULL, 'task_deleted_toast', ?, ?)`,
			)
			.bind(
				auditId,
				workspaceId,
				id,
				JSON.stringify(prev),
				JSON.stringify(deleted),
				JSON.stringify({ key: prev.key }),
				ts,
			),
	]);

	return { task: deleted, auditId };
}

export async function getWorkspaceWorkload(
	db: D1Database,
	now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<WorkloadResponse> {
	const todayISO = getTodayUtcISO(now);
	const [users, tasks] = await Promise.all([
		listUsers(db, workspaceId),
		listTasks(db, {}, now, workspaceId),
	]);

	const members = users
		.map((user) => ({
			...computeMemberWorkload(user, tasks, todayISO),
			user,
		}))
		.sort((a, b) => b.workloadPct - a.workloadPct);

	const activeTasks = tasks.filter((t) => t.status !== "done" && t.status !== "cancelled");
	return {
		members,
		summary: {
			totalActiveTasks: activeTasks.length,
			totalOverdue: activeTasks.filter((t) => t.isOverdue).length,
			totalOverdueP0: activeTasks.filter((t) => t.isOverdue && t.priority === "p0").length,
			overloadedCount: members.filter((m) => m.workloadPct >= 100).length,
		},
	};
}

export async function getUserDeletePreview(
	db: D1Database,
	userId: string,
	now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<DeleteUserPreview> {
	const user = await getUserById(db, userId, workspaceId);
	if (user?.status !== "active") {
		throw new WorkspaceServiceError(404, "user_not_found");
	}

	const todayISO = getTodayUtcISO(now);
	const [users, tasks] = await Promise.all([
		listUsers(db, workspaceId),
		listTasks(db, {}, now, workspaceId),
	]);
	const userOpenTasks = tasks.filter(
		(t) => t.assigneeId === userId && t.status !== "done" && t.status !== "cancelled",
	);
	const overdueP0Tasks = userOpenTasks.filter((t) => t.isOverdue && t.priority === "p0");
	const totalEstimatedHours = userOpenTasks.reduce((sum, t) => sum + t.estimatedHours, 0);

	const suggestedReassignees: Array<MemberWorkload & { user: User }> = users
		.filter((u) => u.id !== userId)
		.map((u) => ({
			...computeMemberWorkload(u, tasks, todayISO),
			user: u,
		}))
		.sort((a, b) => a.workloadPct - b.workloadPct);

	return {
		user,
		activeTaskCount: userOpenTasks.length,
		overdueP0Tasks,
		totalEstimatedHours,
		suggestedReassignees,
	};
}

export async function removeUser(
	db: D1Database,
	userId: string,
	input: z.infer<typeof RemoveUserInputSchema>,
	now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<{ user: User; affectedTaskIds: string[]; auditId: string; reversible: boolean }> {
	const prev = await getUserById(db, userId, workspaceId);
	if (prev?.status !== "active") {
		throw new WorkspaceServiceError(404, "user_not_found");
	}

	if (input.mode === "reassign_and_archive") {
		if (!input.reassignToUserId || input.reassignToUserId === userId) {
			throw new WorkspaceServiceError(400, "invalid_reassign_target");
		}
		const target = await getUserById(db, input.reassignToUserId, workspaceId);
		if (target?.status !== "active") {
			throw new WorkspaceServiceError(400, "invalid_reassign_target");
		}
	}

	const assignedRows = await db
		.prepare(
			"SELECT id, status, assignee_id, record_state FROM tasks WHERE workspace_id = ? AND assignee_id = ? AND record_state = 'active' LIMIT 200",
		)
		.bind(workspaceId, userId)
		.all<{
			id: string;
			status: TaskStatus;
			assignee_id: string | null;
			record_state: RecordState;
		}>();

	const openTaskIds = assignedRows.results
		.filter((r) => r.status !== "done" && r.status !== "cancelled")
		.map((r) => r.id);
	const closedTaskIds = assignedRows.results
		.filter((r) => r.status === "done" || r.status === "cancelled")
		.map((r) => r.id);

	const ts = now.toISOString();
	const auditId = makeId("aud");
	const nextStatus: UserStatus = input.mode === "hard_delete" ? "deleted" : "archived";
	const updatedUser: User = { ...prev, status: nextStatus, updatedAt: ts };
	const stmts: D1PreparedStatement[] = [];

	stmts.push(
		db
			.prepare("UPDATE users SET status = ?, updated_at = ? WHERE id = ? AND workspace_id = ?")
			.bind(nextStatus, ts, userId, workspaceId),
	);

	if (input.mode === "reassign_and_archive" && input.reassignToUserId) {
		for (const tid of openTaskIds) {
			stmts.push(
				db
					.prepare(
						"UPDATE tasks SET assignee_id = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
					)
					.bind(input.reassignToUserId, ts, tid, workspaceId),
			);
		}
	} else if (input.mode === "archive_only") {
		for (const tid of openTaskIds) {
			stmts.push(
				db
					.prepare(
						"UPDATE tasks SET assignee_id = NULL, updated_at = ? WHERE id = ? AND workspace_id = ?",
					)
					.bind(ts, tid, workspaceId),
			);
		}
	} else {
		// hard_delete: soft-delete open tasks & unassign historical closed tasks
		for (const tid of openTaskIds) {
			stmts.push(
				db
					.prepare(
						"UPDATE tasks SET record_state = 'deleted', updated_at = ? WHERE id = ? AND workspace_id = ?",
					)
					.bind(ts, tid, workspaceId),
			);
		}
		for (const tid of closedTaskIds) {
			stmts.push(
				db
					.prepare(
						"UPDATE tasks SET assignee_id = NULL, updated_at = ? WHERE id = ? AND workspace_id = ?",
					)
					.bind(ts, tid, workspaceId),
			);
		}
	}

	const action =
		input.mode === "reassign_and_archive"
			? "user_reassign_and_archive"
			: input.mode === "archive_only"
				? "user_archive_only"
				: "user_hard_delete";

	stmts.push(
		db
			.prepare(
				`INSERT INTO audit_actions (id, workspace_id, entity_type, entity_id, action, previous_state_json, new_state_json, undone_at, summary_code, summary_params_json, created_at)
				 VALUES (?, ?, 'user', ?, ?, ?, ?, NULL, 'team_removed_toast', ?, ?)`,
			)
			.bind(
				auditId,
				workspaceId,
				userId,
				action,
				JSON.stringify({ user: prev, openTaskIds, closedTaskIds }),
				JSON.stringify({ mode: input.mode, reassignToUserId: input.reassignToUserId ?? null }),
				JSON.stringify({ name: prev.name }),
				ts,
			),
	);

	await db.batch(stmts);
	return {
		user: updatedUser,
		affectedTaskIds: openTaskIds,
		auditId,
		reversible: input.mode !== "hard_delete",
	};
}

export async function getBulkUsersDeletePreview(
	db: D1Database,
	userIds: readonly string[],
	now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<BulkRemoveUsersPreview> {
	const uniqueIds = [...new Set(userIds.map((id) => id.trim()).filter(Boolean))];
	if (uniqueIds.length === 0) {
		return {
			members: [],
			activeTaskCount: 0,
			totalEstimatedHours: 0,
			overdueP0Tasks: [],
			missingPreviewCount: 0,
		};
	}

	const [users, tasks] = await Promise.all([
		listUsers(db, workspaceId),
		listTasks(db, {}, now, workspaceId),
	]);
	const usersById = new Map<string, User>();
	for (const user of users) {
		usersById.set(user.id, user);
	}
	const openTasksByUser = new Map<string, TaskWithDerived[]>();
	for (const task of tasks) {
		if (!task.assigneeId || task.status === "done" || task.status === "cancelled") continue;
		const list = openTasksByUser.get(task.assigneeId) ?? [];
		list.push(task);
		openTasksByUser.set(task.assigneeId, list);
	}

	const members: BulkRemoveMemberPreviewItem[] = [];
	const overdueP0Tasks: TaskWithDerived[] = [];
	let activeTaskCount = 0;
	let totalEstimatedHours = 0;
	let missingPreviewCount = 0;

	for (const uid of uniqueIds) {
		const user = usersById.get(uid);
		if (!user) {
			missingPreviewCount += 1;
			members.push({
				id: uid,
				name: uid,
				activeTaskCount: 0,
				totalEstimatedHours: 0,
				overdueP0Count: 0,
			});
			continue;
		}
		const userOpenTasks = openTasksByUser.get(uid) ?? [];
		const userOverdueP0 = userOpenTasks.filter((t) => t.isOverdue && t.priority === "p0");
		const userHours = userOpenTasks.reduce((sum, t) => sum + t.estimatedHours, 0);
		members.push({
			id: user.id,
			name: user.name,
			activeTaskCount: userOpenTasks.length,
			totalEstimatedHours: Math.round(userHours * 10) / 10,
			overdueP0Count: userOverdueP0.length,
		});
		activeTaskCount += userOpenTasks.length;
		totalEstimatedHours += userHours;
		overdueP0Tasks.push(...userOverdueP0);
	}

	return {
		members,
		activeTaskCount,
		totalEstimatedHours: Math.round(totalEstimatedHours * 10) / 10,
		overdueP0Tasks,
		missingPreviewCount,
	};
}

export async function removeUsersBulk(
	db: D1Database,
	userIds: readonly string[],
	input: z.infer<typeof RemoveUserInputSchema>,
	now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<{
	removedCount: number;
	users: User[];
	affectedTaskIds: string[];
	auditIds: string[];
	reversible: boolean;
}> {
	const uniqueIds = [...new Set(userIds.map((id) => id.trim()).filter(Boolean))];
	if (uniqueIds.length === 0) {
		return {
			removedCount: 0,
			users: [],
			affectedTaskIds: [],
			auditIds: [],
			reversible: input.mode !== "hard_delete",
		};
	}

	if (input.mode === "reassign_and_archive") {
		if (!input.reassignToUserId || uniqueIds.includes(input.reassignToUserId)) {
			throw new WorkspaceServiceError(400, "invalid_reassign_target");
		}
		const target = await getUserById(db, input.reassignToUserId, workspaceId);
		if (target?.status !== "active") {
			throw new WorkspaceServiceError(400, "invalid_reassign_target");
		}
	}

	const userPlaceholders = uniqueIds.map(() => "?").join(", ");
	const userRows = await db
		.prepare(
			`SELECT id, name, email, role, department, weekly_capacity_hours, avatar_initials, status, created_at, updated_at
			 FROM users
			 WHERE workspace_id = ? AND id IN (${userPlaceholders})`,
		)
		.bind(workspaceId, ...uniqueIds)
		.all<UserRow>();

	const usersById = new Map<string, User>();
	for (const row of userRows.results) {
		usersById.set(row.id, mapUser(row));
	}
	const prevUsers: User[] = [];
	for (const uid of uniqueIds) {
		const user = usersById.get(uid);
		if (user?.status !== "active") {
			throw new WorkspaceServiceError(404, "user_not_found");
		}
		prevUsers.push(user);
	}

	const assignedRows = await db
		.prepare(
			`SELECT id, status, assignee_id, record_state
			 FROM tasks
			 WHERE workspace_id = ? AND record_state = 'active' AND assignee_id IN (${userPlaceholders})
			 ORDER BY CASE WHEN status IN ('done', 'cancelled') THEN 1 ELSE 0 END ASC
			 LIMIT 500`,
		)
		.bind(workspaceId, ...uniqueIds)
		.all<{
			id: string;
			status: TaskStatus;
			assignee_id: string | null;
			record_state: RecordState;
		}>();

	const openByUser = new Map<string, string[]>();
	const closedByUser = new Map<string, string[]>();
	const allOpenTaskIds: string[] = [];
	for (const row of assignedRows.results) {
		if (!row.assignee_id) continue;
		const isClosed = row.status === "done" || row.status === "cancelled";
		const bucketMap = isClosed ? closedByUser : openByUser;
		const list = bucketMap.get(row.assignee_id) ?? [];
		list.push(row.id);
		bucketMap.set(row.assignee_id, list);
		if (!isClosed) {
			allOpenTaskIds.push(row.id);
		}
	}

	const ts = now.toISOString();
	const nextStatus: UserStatus = input.mode === "hard_delete" ? "deleted" : "archived";
	const action =
		input.mode === "reassign_and_archive"
			? "user_reassign_and_archive"
			: input.mode === "archive_only"
				? "user_archive_only"
				: "user_hard_delete";

	const updatedUsers: User[] = [];
	const auditIds: string[] = [];
	const stmts: D1PreparedStatement[] = [];

	for (const prev of prevUsers) {
		const openTaskIds = openByUser.get(prev.id) ?? [];
		const closedTaskIds = closedByUser.get(prev.id) ?? [];
		const auditId = makeId("aud");
		auditIds.push(auditId);
		updatedUsers.push({ ...prev, status: nextStatus, updatedAt: ts });

		stmts.push(
			db
				.prepare(
					"UPDATE users SET status = ?, updated_at = ? WHERE id = ? AND workspace_id = ? AND status = 'active'",
				)
				.bind(nextStatus, ts, prev.id, workspaceId),
		);

		if (input.mode === "reassign_and_archive" && input.reassignToUserId) {
			for (const tid of openTaskIds) {
				stmts.push(
					db
						.prepare(
							"UPDATE tasks SET assignee_id = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
						)
						.bind(input.reassignToUserId, ts, tid, workspaceId),
				);
			}
		} else if (input.mode === "archive_only") {
			for (const tid of openTaskIds) {
				stmts.push(
					db
						.prepare(
							"UPDATE tasks SET assignee_id = NULL, updated_at = ? WHERE id = ? AND workspace_id = ?",
						)
						.bind(ts, tid, workspaceId),
				);
			}
		} else {
			for (const tid of openTaskIds) {
				stmts.push(
					db
						.prepare(
							"UPDATE tasks SET record_state = 'deleted', updated_at = ? WHERE id = ? AND workspace_id = ?",
						)
						.bind(ts, tid, workspaceId),
				);
			}
			for (const tid of closedTaskIds) {
				stmts.push(
					db
						.prepare(
							"UPDATE tasks SET assignee_id = NULL, updated_at = ? WHERE id = ? AND workspace_id = ?",
						)
						.bind(ts, tid, workspaceId),
				);
			}
		}

		stmts.push(
			db
				.prepare(
					`INSERT INTO audit_actions (id, workspace_id, entity_type, entity_id, action, previous_state_json, new_state_json, undone_at, summary_code, summary_params_json, created_at)
					 VALUES (?, ?, 'user', ?, ?, ?, ?, NULL, 'team_removed_toast', ?, ?)`,
				)
				.bind(
					auditId,
					workspaceId,
					prev.id,
					action,
					JSON.stringify({ user: prev, openTaskIds, closedTaskIds }),
					JSON.stringify({ mode: input.mode, reassignToUserId: input.reassignToUserId ?? null }),
					JSON.stringify({ name: prev.name }),
					ts,
				),
		);
	}

	await db.batch(stmts);
	return {
		removedCount: updatedUsers.length,
		users: updatedUsers,
		affectedTaskIds: allOpenTaskIds,
		auditIds,
		reversible: input.mode !== "hard_delete",
	};
}

export async function undoAuditAction(
	db: D1Database,
	auditId: string,
	now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<UndoResponse> {
	const audit = await db
		.prepare(
			"SELECT id, entity_type, entity_id, action, previous_state_json, new_state_json, undone_at FROM audit_actions WHERE id = ? AND workspace_id = ?",
		)
		.bind(auditId, workspaceId)
		.first<AuditRow>();

	if (!audit) {
		throw new WorkspaceServiceError(404, "audit_not_found");
	}
	if (audit.undone_at) {
		throw new WorkspaceServiceError(409, "already_undone");
	}
	if (audit.action === "user_hard_delete") {
		throw new WorkspaceServiceError(409, "irreversible_action");
	}

	const ts = now.toISOString();
	const stmts: D1PreparedStatement[] = [];

	if (audit.action === "task_create") {
		stmts.push(
			db
				.prepare(
					"UPDATE tasks SET record_state = 'deleted', updated_at = ? WHERE id = ? AND workspace_id = ?",
				)
				.bind(ts, audit.entity_id, workspaceId),
		);
	} else if (audit.action === "task_update" || audit.action === "task_delete") {
		if (!audit.previous_state_json) {
			throw new WorkspaceServiceError(400, "missing_previous_state");
		}
		const prev = JSON.parse(audit.previous_state_json) as Task;
		if (prev.recordState === "active") {
			const current = await db
				.prepare("SELECT record_state FROM tasks WHERE id = ? AND workspace_id = ?")
				.bind(prev.id, workspaceId)
				.first<{ record_state: RecordState }>();
			if (current?.record_state === "deleted") {
				const activeTaskCount = await countActiveTasks(db, workspaceId);
				if (activeTaskCount >= MAX_WORKSPACE_TASKS) {
					throw new WorkspaceServiceError(409, "WORKSPACE_TASK_LIMIT_REACHED");
				}
			}
		}
		stmts.push(
			db
				.prepare(
					`UPDATE tasks SET title = ?, description = ?, status = ?, priority = ?, assignee_id = ?, estimated_hours = ?, due_date = ?, record_state = ?, updated_at = ?
					 WHERE id = ? AND workspace_id = ?`,
				)
				.bind(
					prev.title,
					prev.description,
					prev.status,
					prev.priority,
					prev.assigneeId,
					prev.estimatedHours,
					prev.dueDate,
					prev.recordState,
					ts,
					prev.id,
					workspaceId,
				),
		);
	} else if (audit.action === "user_create") {
		stmts.push(
			db
				.prepare(
					"UPDATE users SET status = 'archived', updated_at = ? WHERE id = ? AND workspace_id = ?",
				)
				.bind(ts, audit.entity_id, workspaceId),
		);
	} else if (audit.action === "user_update") {
		if (!audit.previous_state_json) {
			throw new WorkspaceServiceError(400, "missing_previous_state");
		}
		const prev = JSON.parse(audit.previous_state_json) as User;
		if (prev.status === "active") {
			const current = await db
				.prepare("SELECT status FROM users WHERE id = ? AND workspace_id = ?")
				.bind(prev.id, workspaceId)
				.first<{ status: UserStatus }>();
			if (current && current.status !== "active") {
				const activeUserCount = await countActiveUsersInWorkspace(db, workspaceId);
				if (activeUserCount >= MAX_WORKSPACE_USERS) {
					throw new WorkspaceServiceError(409, "WORKSPACE_USER_LIMIT_REACHED");
				}
			}
		}
		stmts.push(
			db
				.prepare(
					`UPDATE users SET name = ?, email = ?, role = ?, department = ?, weekly_capacity_hours = ?, avatar_initials = ?, status = ?, updated_at = ?
					 WHERE id = ? AND workspace_id = ?`,
				)
				.bind(
					prev.name,
					prev.email,
					prev.role,
					prev.department,
					prev.weeklyCapacityHours,
					prev.avatarInitials,
					prev.status,
					ts,
					prev.id,
					workspaceId,
				),
		);
	} else if (audit.action === "user_reassign_and_archive" || audit.action === "user_archive_only") {
		if (!audit.previous_state_json) {
			throw new WorkspaceServiceError(400, "missing_previous_state");
		}
		const prev = JSON.parse(audit.previous_state_json) as { user: User; openTaskIds: string[] };
		const current = await db
			.prepare("SELECT status FROM users WHERE id = ? AND workspace_id = ?")
			.bind(prev.user.id, workspaceId)
			.first<{ status: UserStatus }>();
		if (current && current.status !== "active") {
			const activeUserCount = await countActiveUsersInWorkspace(db, workspaceId);
			if (activeUserCount >= MAX_WORKSPACE_USERS) {
				throw new WorkspaceServiceError(409, "WORKSPACE_USER_LIMIT_REACHED");
			}
		}
		stmts.push(
			db
				.prepare(
					"UPDATE users SET status = 'active', updated_at = ? WHERE id = ? AND workspace_id = ?",
				)
				.bind(ts, prev.user.id, workspaceId),
		);
		for (const tid of prev.openTaskIds) {
			stmts.push(
				db
					.prepare(
						"UPDATE tasks SET assignee_id = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
					)
					.bind(prev.user.id, ts, tid, workspaceId),
			);
		}
	} else {
		throw new WorkspaceServiceError(400, "unsupported_undo_action");
	}

	const claim = await db
		.prepare(
			"UPDATE audit_actions SET undone_at = ? WHERE id = ? AND workspace_id = ? AND undone_at IS NULL",
		)
		.bind(ts, audit.id, workspaceId)
		.run();
	if ((claim.meta?.changes ?? 0) === 0) {
		throw new WorkspaceServiceError(409, "already_undone");
	}
	try {
		await db.batch(stmts);
	} catch (err) {
		await db
			.prepare("UPDATE audit_actions SET undone_at = NULL WHERE id = ? AND workspace_id = ?")
			.bind(audit.id, workspaceId)
			.run()
			.catch(() => undefined);
		throw err;
	}

	return {
		ok: true,
		auditId: audit.id,
		entityType: audit.entity_type,
		entityId: audit.entity_id,
		action: audit.action,
	};
}
