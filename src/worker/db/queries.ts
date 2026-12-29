import {
	DEFAULT_WORKSPACE_ID,
	MAX_ACTIVE_SCHEDULES_PER_WORKSPACE,
	MAX_ATTACHMENTS_PER_TURN,
	MAX_CHAT_MESSAGE_CHARS,
	MAX_DAILY_CHAT_TURNS,
	MAX_DAILY_KB_UPLOADS,
	MAX_DAILY_SCHEDULED_RUNS,
	MAX_DOC_CHUNKS,
	MAX_KB_TEXT_PDF_BYTES,
	MAX_TOTAL_SCHEDULES_PER_WORKSPACE,
	MAX_WORKSPACE_KB_DOCS,
	MAX_WORKSPACE_KB_MEMORIES,
	MAX_WORKSPACE_TASKS,
	MAX_WORKSPACE_THREADS,
	MAX_WORKSPACE_USERS,
	MIN_SCHEDULE_INTERVAL_MINUTES,
	WORKSPACE_TOUCH_INTERVAL_MS,
	WORKSPACE_TTL_HOURS,
} from "../../shared/constants";
import type { WorkspaceLimits, WorkspaceQuota } from "../../shared/types";

const MS_PER_HOUR = 3_600_000;

export async function checkDatabaseHealth(db: D1Database): Promise<boolean> {
	const row = await db.prepare("SELECT 1 AS ok").first<{ ok: number }>();
	return row?.ok === 1;
}

export async function countUsers(
	db: D1Database,
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<number> {
	const row = await db
		.prepare("SELECT COUNT(*) AS count FROM users WHERE workspace_id = ? AND status = 'active'")
		.bind(workspaceId)
		.first<{ count: number }>();
	return row?.count ?? 0;
}

export async function countAllUsers(
	db: D1Database,
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<number> {
	const row = await db
		.prepare("SELECT COUNT(*) AS count FROM users WHERE workspace_id = ?")
		.bind(workspaceId)
		.first<{ count: number }>();
	return row?.count ?? 0;
}

export function getUtcDayString(now: Date = new Date()): string {
	return now.toISOString().slice(0, 10);
}

export function getNextUtcMidnightIso(now: Date = new Date()): string {
	return new Date(
		Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
	).toISOString();
}

export function buildWorkspaceLimits(): WorkspaceLimits {
	return {
		ttlHours: WORKSPACE_TTL_HOURS,
		maxKbDocs: MAX_WORKSPACE_KB_DOCS,
		maxDocChunks: MAX_DOC_CHUNKS,
		maxKbFileBytes: MAX_KB_TEXT_PDF_BYTES,
		maxKbMemories: MAX_WORKSPACE_KB_MEMORIES,
		maxTasks: MAX_WORKSPACE_TASKS,
		maxUsers: MAX_WORKSPACE_USERS,
		maxThreads: MAX_WORKSPACE_THREADS,
		maxMessageChars: MAX_CHAT_MESSAGE_CHARS,
		maxAttachmentsPerTurn: MAX_ATTACHMENTS_PER_TURN,
		maxActiveSchedules: MAX_ACTIVE_SCHEDULES_PER_WORKSPACE,
		maxTotalSchedules: MAX_TOTAL_SCHEDULES_PER_WORKSPACE,
		minScheduleIntervalMinutes: MIN_SCHEDULE_INTERVAL_MINUTES,
	};
}

interface WorkspaceRow {
	id: string;
	created_at: string;
	last_active_at: string;
	expires_at: string;
}

export async function getWorkspaceById(
	db: D1Database,
	workspaceId: string,
): Promise<{ id: string; createdAt: string; lastActiveAt: string; expiresAt: string } | null> {
	const row = await db
		.prepare("SELECT id, created_at, last_active_at, expires_at FROM workspaces WHERE id = ?")
		.bind(workspaceId)
		.first<WorkspaceRow>();
	if (!row) return null;
	return {
		id: row.id,
		createdAt: row.created_at,
		lastActiveAt: row.last_active_at,
		expiresAt: row.expires_at,
	};
}

export async function touchWorkspaceIfStale(
	db: D1Database,
	workspaceId: string,
	now: Date = new Date(),
): Promise<void> {
	const nowIso = now.toISOString();
	const staleBeforeIso = new Date(now.getTime() - WORKSPACE_TOUCH_INTERVAL_MS).toISOString();
	const expiresIso = new Date(now.getTime() + WORKSPACE_TTL_HOURS * MS_PER_HOUR).toISOString();
	await db
		.prepare(
			`UPDATE workspaces
			 SET last_active_at = ?, expires_at = ?
			 WHERE id = ? AND last_active_at < ?`,
		)
		.bind(nowIso, expiresIso, workspaceId, staleBeforeIso)
		.run();
}

interface WorkspaceUsageRow {
	chat_turns: number;
	kb_uploads: number;
	scheduled_runs: number;
}

function buildQuota(
	day: string,
	chatTurnsUsed: number,
	kbUploadsUsed: number,
	scheduledRunsUsed: number,
	now: Date,
	chatTurnsLimit: number = MAX_DAILY_CHAT_TURNS,
	kbUploadsLimit: number = MAX_DAILY_KB_UPLOADS,
	scheduledRunsLimit: number = MAX_DAILY_SCHEDULED_RUNS,
): WorkspaceQuota {
	return {
		day,
		chatTurnsUsed,
		chatTurnsLimit,
		kbUploadsUsed,
		kbUploadsLimit,
		scheduledRunsUsed,
		scheduledRunsLimit,
		resetAt: getNextUtcMidnightIso(now),
	};
}

export async function getWorkspaceUsage(
	db: D1Database,
	workspaceId: string,
	now: Date = new Date(),
): Promise<WorkspaceQuota> {
	const day = getUtcDayString(now);
	const row = await db
		.prepare(
			"SELECT chat_turns, kb_uploads, scheduled_runs FROM workspace_usage WHERE workspace_id = ? AND day = ?",
		)
		.bind(workspaceId, day)
		.first<WorkspaceUsageRow>();
	return buildQuota(day, row?.chat_turns ?? 0, row?.kb_uploads ?? 0, row?.scheduled_runs ?? 0, now);
}

export async function reserveChatTurn(
	db: D1Database,
	workspaceId: string,
	limit: number = MAX_DAILY_CHAT_TURNS,
	now: Date = new Date(),
): Promise<{ allowed: boolean; quota: WorkspaceQuota }> {
	const day = getUtcDayString(now);
	if (limit <= 0) {
		const quota = await getWorkspaceUsage(db, workspaceId, now);
		return { allowed: false, quota: { ...quota, chatTurnsLimit: limit } };
	}

	const row = await db
		.prepare(
			`INSERT INTO workspace_usage (workspace_id, day, chat_turns, kb_uploads, scheduled_runs)
			 VALUES (?, ?, 1, 0, 0)
			 ON CONFLICT(workspace_id, day) DO UPDATE
			 SET chat_turns = chat_turns + 1
			 WHERE workspace_usage.chat_turns < ?
			 RETURNING chat_turns, kb_uploads, scheduled_runs`,
		)
		.bind(workspaceId, day, limit)
		.first<WorkspaceUsageRow>();

	if (row) {
		return {
			allowed: true,
			quota: buildQuota(
				day,
				row.chat_turns,
				row.kb_uploads,
				row.scheduled_runs,
				now,
				limit,
				MAX_DAILY_KB_UPLOADS,
				MAX_DAILY_SCHEDULED_RUNS,
			),
		};
	}

	const quota = await getWorkspaceUsage(db, workspaceId, now);
	return { allowed: false, quota: { ...quota, chatTurnsLimit: limit } };
}

export async function reserveKbUpload(
	db: D1Database,
	workspaceId: string,
	limit: number = MAX_DAILY_KB_UPLOADS,
	now: Date = new Date(),
): Promise<{ allowed: boolean; quota: WorkspaceQuota }> {
	const day = getUtcDayString(now);
	if (limit <= 0) {
		const quota = await getWorkspaceUsage(db, workspaceId, now);
		return { allowed: false, quota: { ...quota, kbUploadsLimit: limit } };
	}

	const row = await db
		.prepare(
			`INSERT INTO workspace_usage (workspace_id, day, chat_turns, kb_uploads, scheduled_runs)
			 VALUES (?, ?, 0, 1, 0)
			 ON CONFLICT(workspace_id, day) DO UPDATE
			 SET kb_uploads = kb_uploads + 1
			 WHERE workspace_usage.kb_uploads < ?
			 RETURNING chat_turns, kb_uploads, scheduled_runs`,
		)
		.bind(workspaceId, day, limit)
		.first<WorkspaceUsageRow>();

	if (row) {
		return {
			allowed: true,
			quota: buildQuota(
				day,
				row.chat_turns,
				row.kb_uploads,
				row.scheduled_runs,
				now,
				MAX_DAILY_CHAT_TURNS,
				limit,
				MAX_DAILY_SCHEDULED_RUNS,
			),
		};
	}

	const quota = await getWorkspaceUsage(db, workspaceId, now);
	return { allowed: false, quota: { ...quota, kbUploadsLimit: limit } };
}

export async function reserveScheduledRun(
	db: D1Database,
	workspaceId: string,
	limit: number = MAX_DAILY_SCHEDULED_RUNS,
	now: Date = new Date(),
): Promise<{ allowed: boolean; quota: WorkspaceQuota }> {
	const day = getUtcDayString(now);
	if (limit <= 0) {
		const quota = await getWorkspaceUsage(db, workspaceId, now);
		return { allowed: false, quota: { ...quota, scheduledRunsLimit: limit } };
	}

	const row = await db
		.prepare(
			`INSERT INTO workspace_usage (workspace_id, day, chat_turns, kb_uploads, scheduled_runs)
			 VALUES (?, ?, 0, 0, 1)
			 ON CONFLICT(workspace_id, day) DO UPDATE
			 SET scheduled_runs = scheduled_runs + 1
			 WHERE workspace_usage.scheduled_runs < ?
			 RETURNING chat_turns, kb_uploads, scheduled_runs`,
		)
		.bind(workspaceId, day, limit)
		.first<WorkspaceUsageRow>();

	if (row) {
		return {
			allowed: true,
			quota: buildQuota(
				day,
				row.chat_turns,
				row.kb_uploads,
				row.scheduled_runs,
				now,
				MAX_DAILY_CHAT_TURNS,
				MAX_DAILY_KB_UPLOADS,
				limit,
			),
		};
	}

	const quota = await getWorkspaceUsage(db, workspaceId, now);
	return { allowed: false, quota: { ...quota, scheduledRunsLimit: limit } };
}

export async function refundKbUpload(
	db: D1Database,
	workspaceId: string,
	now: Date = new Date(),
): Promise<void> {
	const day = getUtcDayString(now);
	await db
		.prepare(
			`UPDATE workspace_usage
			 SET kb_uploads = CASE WHEN kb_uploads > 0 THEN kb_uploads - 1 ELSE 0 END
			 WHERE workspace_id = ? AND day = ?`,
		)
		.bind(workspaceId, day)
		.run();
}

export async function countGlobalActiveVectors(db: D1Database): Promise<number> {
	const [chunksRes, memoriesRes] = await db.batch([
		db.prepare("SELECT COUNT(*) AS count FROM kb_document_chunks WHERE status = 'active'"),
		db.prepare("SELECT COUNT(*) AS count FROM kb_memories WHERE status = 'active'"),
	]);
	const chunksCount = Number(
		(chunksRes?.results?.[0] as { count: number } | undefined)?.count ?? 0,
	);
	const memoriesCount = Number(
		(memoriesRes?.results?.[0] as { count: number } | undefined)?.count ?? 0,
	);
	return chunksCount + memoriesCount;
}
