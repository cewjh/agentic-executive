import { type Agent, getAgentByName } from "agents";
import {
	type Locale,
	MAX_ACTIVE_SCHEDULES_PER_WORKSPACE,
	MAX_TOTAL_SCHEDULES_PER_WORKSPACE,
} from "../../shared/constants";
import {
	computeNextRunAt,
	computeUpcomingRuns,
	describeScheduleHuman,
	isValidIanaTimeZone,
} from "../../shared/scheduling";
import type {
	CreateScheduleInput,
	ExecutedActionReceipt,
	InboxItem,
	InboxItemKind,
	InboxItemSeverity,
	InboxItemStatus,
	JobRun,
	JobRunStatus,
	ScheduleAccessMode,
	ScheduledJob,
	ScheduleSpec,
	ScheduleStatus,
	ScheduleTriggerType,
	UpdateScheduleInput,
} from "../../shared/types";
import type { AppEnv } from "../env";

export type ScheduleErrorCode =
	| "INVALID_TIMEZONE"
	| "ONCE_MUST_BE_FUTURE"
	| "SCHEDULE_HAS_NO_FUTURE_RUN"
	| "MAX_TOTAL_SCHEDULES"
	| "MAX_ACTIVE_SCHEDULES";

export class ScheduleValidationError extends Error {
	readonly code: ScheduleErrorCode;
	readonly status: number;

	constructor(code: ScheduleErrorCode, message?: string, status = 400) {
		super(message ?? code);
		this.name = "ScheduleValidationError";
		this.code = code;
		this.status = status;
	}
}

interface ScheduledJobRow {
	id: string;
	workspace_id: string;
	title: string;
	prompt: string;
	access_mode: ScheduleAccessMode;
	schedule_spec_json: string;
	timezone: string;
	locale: Locale;
	status: ScheduleStatus;
	next_run_at: string | null;
	last_run_at: string | null;
	run_count: number;
	consecutive_failures: number;
	last_error_code: string | null;
	created_at: string;
	updated_at: string;
}

interface JobRunRow {
	id: string;
	workspace_id: string;
	job_id: string;
	trigger_type: ScheduleTriggerType;
	scheduled_for: string | null;
	status: JobRunStatus;
	summary_markdown: string;
	actions_json: string;
	skip_reason: string | null;
	error_code: string | null;
	error_message: string | null;
	started_at: string;
	finished_at: string | null;
}

interface InboxItemRow {
	id: string;
	workspace_id: string;
	job_id: string | null;
	run_id: string | null;
	kind: InboxItemKind;
	severity: InboxItemSeverity;
	title: string;
	body_markdown: string;
	meta_code: string | null;
	meta_params_json: string;
	actions_json: string;
	status: InboxItemStatus;
	created_at: string;
	read_at: string | null;
}

function safeParseJson<T>(raw: string, fallback: T): T {
	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

function rowToScheduledJob(row: ScheduledJobRow, now: Date): ScheduledJob {
	const schedule = safeParseJson<ScheduleSpec>(row.schedule_spec_json, {
		kind: "daily",
		localTime: "09:00",
	});
	const safeTz = isValidIanaTimeZone(row.timezone) ? row.timezone : "UTC";
	const upcomingRuns =
		row.status === "completed" ? [] : computeUpcomingRuns(schedule, safeTz, now, 3, row.run_count);

	return {
		id: row.id,
		title: row.title,
		prompt: row.prompt,
		accessMode: row.access_mode,
		schedule,
		timezone: safeTz,
		locale: row.locale,
		status: row.status,
		nextRunAt: row.next_run_at,
		lastRunAt: row.last_run_at,
		runCount: row.run_count,
		consecutiveFailures: row.consecutive_failures,
		lastErrorCode: row.last_error_code,
		upcomingRuns,
		humanSchedule: describeScheduleHuman(schedule, safeTz, row.locale),
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

function rowToJobRun(row: JobRunRow): JobRun {
	return {
		id: row.id,
		jobId: row.job_id,
		triggerType: row.trigger_type,
		scheduledFor: row.scheduled_for,
		status: row.status,
		summaryMarkdown: row.summary_markdown,
		actions: safeParseJson<ExecutedActionReceipt[]>(row.actions_json, []),
		skipReason: row.skip_reason,
		errorCode: row.error_code,
		errorMessage: row.error_message,
		startedAt: row.started_at,
		finishedAt: row.finished_at,
	};
}

function rowToInboxItem(row: InboxItemRow): InboxItem {
	return {
		id: row.id,
		jobId: row.job_id,
		runId: row.run_id,
		kind: row.kind,
		severity: row.severity,
		title: row.title,
		bodyMarkdown: row.body_markdown,
		metaCode: row.meta_code,
		metaParams: safeParseJson<Record<string, string | number | boolean>>(row.meta_params_json, {}),
		actions: safeParseJson<ExecutedActionReceipt[]>(row.actions_json, []),
		status: row.status,
		createdAt: row.created_at,
		readAt: row.read_at,
	};
}

function validateAndComputeNextRun(
	spec: ScheduleSpec,
	timezone: string,
	now: Date,
	completedRuns: number,
): string {
	if (!isValidIanaTimeZone(timezone)) {
		throw new ScheduleValidationError("INVALID_TIMEZONE", `Invalid IANA time zone: ${timezone}`);
	}
	if (spec.kind === "once") {
		const targetMs = Date.parse(spec.runAtIso);
		if (Number.isNaN(targetMs) || targetMs <= now.getTime()) {
			throw new ScheduleValidationError(
				"ONCE_MUST_BE_FUTURE",
				"One-shot schedule runAtIso must be in the future",
			);
		}
	}
	const nextRunAt = computeNextRunAt(spec, timezone, now, completedRuns);
	if (!nextRunAt) {
		throw new ScheduleValidationError(
			"SCHEDULE_HAS_NO_FUTURE_RUN",
			"Schedule produces no future occurrence",
		);
	}
	return nextRunAt;
}

async function countSchedules(
	db: D1Database,
	workspaceId: string,
): Promise<{ total: number; active: number }> {
	const [totalRes, activeRes] = await db.batch([
		db
			.prepare("SELECT COUNT(*) AS count FROM scheduled_jobs WHERE workspace_id = ?")
			.bind(workspaceId),
		db
			.prepare(
				"SELECT COUNT(*) AS count FROM scheduled_jobs WHERE workspace_id = ? AND status = 'active'",
			)
			.bind(workspaceId),
	]);
	return {
		total: Number((totalRes?.results?.[0] as { count?: number } | undefined)?.count ?? 0),
		active: Number((activeRes?.results?.[0] as { count?: number } | undefined)?.count ?? 0),
	};
}

export async function listScheduledJobs(
	db: D1Database,
	workspaceId: string,
	now: Date = new Date(),
): Promise<ScheduledJob[]> {
	const res = await db
		.prepare(
			`SELECT id, workspace_id, title, prompt, access_mode, schedule_spec_json, timezone, locale,
			        status, next_run_at, last_run_at, run_count, consecutive_failures, last_error_code,
			        created_at, updated_at
			 FROM scheduled_jobs
			 WHERE workspace_id = ?
			 ORDER BY updated_at DESC
			 LIMIT 50`,
		)
		.bind(workspaceId)
		.all<ScheduledJobRow>();

	return res.results.map((row) => rowToScheduledJob(row, now));
}

export async function getScheduledJobById(
	db: D1Database,
	workspaceId: string,
	jobId: string,
	now: Date = new Date(),
): Promise<ScheduledJob | null> {
	const row = await db
		.prepare(
			`SELECT id, workspace_id, title, prompt, access_mode, schedule_spec_json, timezone, locale,
			        status, next_run_at, last_run_at, run_count, consecutive_failures, last_error_code,
			        created_at, updated_at
			 FROM scheduled_jobs
			 WHERE workspace_id = ? AND id = ?`,
		)
		.bind(workspaceId, jobId)
		.first<ScheduledJobRow>();

	return row ? rowToScheduledJob(row, now) : null;
}

export async function createScheduledJob(
	db: D1Database,
	workspaceId: string,
	input: CreateScheduleInput,
	now: Date = new Date(),
): Promise<ScheduledJob> {
	const timezone = input.timezone?.trim() || "UTC";
	const locale: Locale = input.locale ?? "en";
	const status: ScheduleStatus = input.startPaused ? "paused" : "active";

	const counts = await countSchedules(db, workspaceId);
	if (counts.total >= MAX_TOTAL_SCHEDULES_PER_WORKSPACE) {
		throw new ScheduleValidationError(
			"MAX_TOTAL_SCHEDULES",
			`Maximum of ${MAX_TOTAL_SCHEDULES_PER_WORKSPACE} automations reached`,
			409,
		);
	}
	if (status === "active" && counts.active >= MAX_ACTIVE_SCHEDULES_PER_WORKSPACE) {
		throw new ScheduleValidationError(
			"MAX_ACTIVE_SCHEDULES",
			`Maximum of ${MAX_ACTIVE_SCHEDULES_PER_WORKSPACE} active automations reached`,
			409,
		);
	}

	const nextRunAt =
		status === "active"
			? validateAndComputeNextRun(input.schedule, timezone, now, 0)
			: (() => {
					if (!isValidIanaTimeZone(timezone)) {
						throw new ScheduleValidationError(
							"INVALID_TIMEZONE",
							`Invalid IANA time zone: ${timezone}`,
						);
					}
					if (input.schedule.kind === "once") {
						const targetMs = Date.parse(input.schedule.runAtIso);
						if (Number.isNaN(targetMs) || targetMs <= now.getTime()) {
							throw new ScheduleValidationError(
								"ONCE_MUST_BE_FUTURE",
								"One-shot schedule runAtIso must be in the future",
							);
						}
					}
					return null;
				})();

	const id = `sched-${crypto.randomUUID()}`;
	const nowIso = now.toISOString();
	const specJson = JSON.stringify(input.schedule);

	await db
		.prepare(
			`INSERT INTO scheduled_jobs
			 (id, workspace_id, title, prompt, access_mode, schedule_spec_json, timezone, locale,
			  status, next_run_at, last_run_at, run_count, consecutive_failures, last_error_code,
			  created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, 0, NULL, ?, ?)`,
		)
		.bind(
			id,
			workspaceId,
			input.title,
			input.prompt,
			input.accessMode,
			specJson,
			timezone,
			locale,
			status,
			nextRunAt,
			nowIso,
			nowIso,
		)
		.run();

	return rowToScheduledJob(
		{
			id,
			workspace_id: workspaceId,
			title: input.title,
			prompt: input.prompt,
			access_mode: input.accessMode,
			schedule_spec_json: specJson,
			timezone,
			locale,
			status,
			next_run_at: nextRunAt,
			last_run_at: null,
			run_count: 0,
			consecutive_failures: 0,
			last_error_code: null,
			created_at: nowIso,
			updated_at: nowIso,
		},
		now,
	);
}

export async function updateScheduledJob(
	db: D1Database,
	workspaceId: string,
	jobId: string,
	patch: UpdateScheduleInput,
	now: Date = new Date(),
): Promise<ScheduledJob | null> {
	const existing = await db
		.prepare(
			`SELECT id, workspace_id, title, prompt, access_mode, schedule_spec_json, timezone, locale,
			        status, next_run_at, last_run_at, run_count, consecutive_failures, last_error_code,
			        created_at, updated_at
			 FROM scheduled_jobs
			 WHERE workspace_id = ? AND id = ?`,
		)
		.bind(workspaceId, jobId)
		.first<ScheduledJobRow>();

	if (!existing) return null;

	const currentSpec = safeParseJson<ScheduleSpec>(existing.schedule_spec_json, {
		kind: "daily",
		localTime: "09:00",
	});
	const nextTitle = patch.title ?? existing.title;
	const nextPrompt = patch.prompt ?? existing.prompt;
	const nextAccessMode = patch.accessMode ?? existing.access_mode;
	const nextSchedule = patch.schedule ?? currentSpec;
	const nextTimezone = patch.timezone?.trim() || existing.timezone;
	const nextLocale = patch.locale ?? existing.locale;
	const nextStatus: ScheduleStatus = patch.status ?? existing.status;

	const isResuming = nextStatus === "active" && existing.status !== "active";
	if (isResuming) {
		const counts = await countSchedules(db, workspaceId);
		if (counts.active >= MAX_ACTIVE_SCHEDULES_PER_WORKSPACE) {
			throw new ScheduleValidationError(
				"MAX_ACTIVE_SCHEDULES",
				`Maximum of ${MAX_ACTIVE_SCHEDULES_PER_WORKSPACE} active automations reached`,
				409,
			);
		}
	}

	if (!isValidIanaTimeZone(nextTimezone)) {
		throw new ScheduleValidationError(
			"INVALID_TIMEZONE",
			`Invalid IANA time zone: ${nextTimezone}`,
		);
	}

	const scheduleChanged = patch.schedule !== undefined || patch.timezone !== undefined;
	let nextRunAt = existing.next_run_at;
	let nextConsecutiveFailures = existing.consecutive_failures;
	let nextLastErrorCode = existing.last_error_code;

	if (isResuming) {
		nextConsecutiveFailures = 0;
		nextLastErrorCode = null;
	}

	if (nextStatus === "active") {
		if (isResuming || scheduleChanged || !existing.next_run_at) {
			const completedForCalc = nextSchedule.kind === "once" ? 0 : existing.run_count;
			nextRunAt = validateAndComputeNextRun(nextSchedule, nextTimezone, now, completedForCalc);
		}
	} else {
		nextRunAt = null;
		if (nextSchedule.kind === "once" && scheduleChanged) {
			const targetMs = Date.parse(nextSchedule.runAtIso);
			if (Number.isNaN(targetMs) || targetMs <= now.getTime()) {
				throw new ScheduleValidationError(
					"ONCE_MUST_BE_FUTURE",
					"One-shot schedule runAtIso must be in the future",
				);
			}
		}
	}

	const nowIso = now.toISOString();
	const nextSpecJson = JSON.stringify(nextSchedule);

	await db
		.prepare(
			`UPDATE scheduled_jobs
			 SET title = ?, prompt = ?, access_mode = ?, schedule_spec_json = ?, timezone = ?,
			     locale = ?, status = ?, next_run_at = ?, consecutive_failures = ?, last_error_code = ?,
			     updated_at = ?
			 WHERE workspace_id = ? AND id = ?`,
		)
		.bind(
			nextTitle,
			nextPrompt,
			nextAccessMode,
			nextSpecJson,
			nextTimezone,
			nextLocale,
			nextStatus,
			nextRunAt,
			nextConsecutiveFailures,
			nextLastErrorCode,
			nowIso,
			workspaceId,
			jobId,
		)
		.run();

	return rowToScheduledJob(
		{
			...existing,
			title: nextTitle,
			prompt: nextPrompt,
			access_mode: nextAccessMode,
			schedule_spec_json: nextSpecJson,
			timezone: nextTimezone,
			locale: nextLocale,
			status: nextStatus,
			next_run_at: nextRunAt,
			consecutive_failures: nextConsecutiveFailures,
			last_error_code: nextLastErrorCode,
			updated_at: nowIso,
		},
		now,
	);
}

export async function deleteScheduledJob(
	db: D1Database,
	workspaceId: string,
	jobId: string,
): Promise<boolean> {
	const res = await db
		.prepare("DELETE FROM scheduled_jobs WHERE workspace_id = ? AND id = ?")
		.bind(workspaceId, jobId)
		.run();
	return (res.meta?.changes ?? 0) > 0;
}

export async function listJobRuns(
	db: D1Database,
	workspaceId: string,
	jobId: string,
	limit = 20,
): Promise<JobRun[]> {
	const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
	const res = await db
		.prepare(
			`SELECT id, workspace_id, job_id, trigger_type, scheduled_for, status, summary_markdown,
			        actions_json, skip_reason, error_code, error_message, started_at, finished_at
			 FROM job_runs
			 WHERE workspace_id = ? AND job_id = ?
			 ORDER BY started_at DESC
			 LIMIT ?`,
		)
		.bind(workspaceId, jobId, safeLimit)
		.all<JobRunRow>();

	return res.results.map(rowToJobRun);
}

export interface ListInboxFilters {
	status?: InboxItemStatus | "all";
	kind?: InboxItemKind | "all";
	limit?: number;
}

export async function listInboxItems(
	db: D1Database,
	workspaceId: string,
	filters: ListInboxFilters = {},
): Promise<InboxItem[]> {
	const conditions = ["workspace_id = ?"];
	const params: Array<string | number> = [workspaceId];

	if (filters.status && filters.status !== "all") {
		conditions.push("status = ?");
		params.push(filters.status);
	}
	if (filters.kind && filters.kind !== "all") {
		conditions.push("kind = ?");
		params.push(filters.kind);
	}
	const safeLimit = Math.max(1, Math.min(100, Math.floor(filters.limit ?? 50)));
	params.push(safeLimit);

	const res = await db
		.prepare(
			`SELECT id, workspace_id, job_id, run_id, kind, severity, title, body_markdown,
			        meta_code, meta_params_json, actions_json, status, created_at, read_at
			 FROM inbox_items
			 WHERE ${conditions.join(" AND ")}
			 ORDER BY created_at DESC
			 LIMIT ?`,
		)
		.bind(...params)
		.all<InboxItemRow>();

	return res.results.map(rowToInboxItem);
}

export async function updateInboxItemStatus(
	db: D1Database,
	workspaceId: string,
	itemId: string,
	status: InboxItemStatus,
	now: Date = new Date(),
): Promise<InboxItem | null> {
	const existing = await db
		.prepare(
			`SELECT id, workspace_id, job_id, run_id, kind, severity, title, body_markdown,
			        meta_code, meta_params_json, actions_json, status, created_at, read_at
			 FROM inbox_items
			 WHERE workspace_id = ? AND id = ?`,
		)
		.bind(workspaceId, itemId)
		.first<InboxItemRow>();

	if (!existing) return null;

	const readAt = status === "unread" ? null : (existing.read_at ?? now.toISOString());

	await db
		.prepare("UPDATE inbox_items SET status = ?, read_at = ? WHERE workspace_id = ? AND id = ?")
		.bind(status, readAt, workspaceId, itemId)
		.run();

	return rowToInboxItem({
		...existing,
		status,
		read_at: readAt,
	});
}

export async function markAllInboxRead(
	db: D1Database,
	workspaceId: string,
	now: Date = new Date(),
): Promise<number> {
	const nowIso = now.toISOString();
	const res = await db
		.prepare(
			`UPDATE inbox_items
			 SET status = 'read', read_at = ?
			 WHERE workspace_id = ? AND status = 'unread'`,
		)
		.bind(nowIso, workspaceId)
		.run();
	return res.meta?.changes ?? 0;
}

export interface CreateInboxItemInput {
	id?: string;
	workspaceId: string;
	jobId?: string | null;
	runId?: string | null;
	kind: InboxItemKind;
	severity: InboxItemSeverity;
	title: string;
	bodyMarkdown: string;
	metaCode?: string | null;
	metaParams?: Record<string, string | number | boolean>;
	actions?: ExecutedActionReceipt[];
	status?: InboxItemStatus;
	now?: Date;
}

export async function createInboxItem(
	db: D1Database,
	input: CreateInboxItemInput,
): Promise<InboxItem> {
	const id = input.id ?? `inbox-${crypto.randomUUID()}`;
	const nowIso = (input.now ?? new Date()).toISOString();
	const status: InboxItemStatus = input.status ?? "unread";
	const metaParams = input.metaParams ?? {};
	const actions = input.actions ?? [];
	const readAt = status === "unread" ? null : nowIso;

	await db
		.prepare(
			`INSERT INTO inbox_items
			 (id, workspace_id, job_id, run_id, kind, severity, title, body_markdown,
			  meta_code, meta_params_json, actions_json, status, created_at, read_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		)
		.bind(
			id,
			input.workspaceId,
			input.jobId ?? null,
			input.runId ?? null,
			input.kind,
			input.severity,
			input.title,
			input.bodyMarkdown,
			input.metaCode ?? null,
			JSON.stringify(metaParams),
			JSON.stringify(actions),
			status,
			nowIso,
			readAt,
		)
		.run();

	return {
		id,
		jobId: input.jobId ?? null,
		runId: input.runId ?? null,
		kind: input.kind,
		severity: input.severity,
		title: input.title,
		bodyMarkdown: input.bodyMarkdown,
		metaCode: input.metaCode ?? null,
		metaParams,
		actions,
		status,
		createdAt: nowIso,
		readAt,
	};
}

export async function countWorkspaceHubBadges(
	db: D1Database,
	workspaceId: string,
): Promise<{
	unreadPassiveCount: number;
	unreadAlertCount: number;
	activeScheduleCount: number;
}> {
	const [passiveRes, alertRes, activeRes] = await db.batch([
		db
			.prepare(
				`SELECT COUNT(*) AS count FROM inbox_items
				 WHERE workspace_id = ? AND status = 'unread' AND kind IN ('briefing', 'action_receipt')`,
			)
			.bind(workspaceId),
		db
			.prepare(
				`SELECT COUNT(*) AS count FROM inbox_items
				 WHERE workspace_id = ? AND status = 'unread' AND kind = 'alert'`,
			)
			.bind(workspaceId),
		db
			.prepare(
				"SELECT COUNT(*) AS count FROM scheduled_jobs WHERE workspace_id = ? AND status = 'active'",
			)
			.bind(workspaceId),
	]);

	return {
		unreadPassiveCount: Number(
			(passiveRes?.results?.[0] as { count?: number } | undefined)?.count ?? 0,
		),
		unreadAlertCount: Number(
			(alertRes?.results?.[0] as { count?: number } | undefined)?.count ?? 0,
		),
		activeScheduleCount: Number(
			(activeRes?.results?.[0] as { count?: number } | undefined)?.count ?? 0,
		),
	};
}

/**
 * Best-effort RPC push to the workspace's WorkspaceHubAgent DO so connected
 * LeftRail badges and Inbox/Automations views refresh live.
 * Safe no-op when the DO binding is absent (e.g., unit tests).
 */
export async function notifyWorkspaceHub(env: AppEnv, workspaceId: string): Promise<void> {
	if (!env.WorkspaceHubAgent) {
		return;
	}
	try {
		const stub = await getAgentByName(
			env.WorkspaceHubAgent as unknown as DurableObjectNamespace<Agent<Env>>,
			workspaceId,
		);
		await (stub as unknown as { syncWorkspace: (id: string) => Promise<unknown> }).syncWorkspace(
			workspaceId,
		);
	} catch (err) {
		console.warn("[scheduling] notifyWorkspaceHub failed", workspaceId, err);
	}
}
