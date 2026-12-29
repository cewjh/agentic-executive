import { DEFAULT_WORKSPACE_ID, PLUGIN_IDS, WORKSPACE_TTL_HOURS } from "../../shared/constants";
import { getTodayUtcISO } from "../../shared/workload";

const MS_PER_DAY = 86_400_000;
const MS_PER_HOUR = 3_600_000;

function offsetIsoDate(todayISO: string, daysDelta: number): string {
	const [y = 0, m = 1, d = 1] = todayISO.split("-").map(Number);
	const dt = new Date(Date.UTC(y, m - 1, d) + daysDelta * MS_PER_DAY);
	return dt.toISOString().slice(0, 10);
}

/**
 * Idempotent workspace-scoped demo data seeder using bound JS ISO timestamps
 * (never SQLite CURRENT_TIMESTAMP). Executes all writes in one D1 batch.
 */
export async function seedDemoData(
	db: D1Database,
	workspaceId: string = DEFAULT_WORKSPACE_ID,
	now: Date = new Date(),
): Promise<{ seededAt: string }> {
	const nowIso = now.toISOString();
	const expiresIso = new Date(now.getTime() + WORKSPACE_TTL_HOURS * MS_PER_HOUR).toISOString();
	const todayIso = getTodayUtcISO(now);

	const workspaceStatement = db
		.prepare(
			`INSERT OR IGNORE INTO workspaces (id, created_at, last_active_at, expires_at)
			 VALUES (?, ?, ?, ?)`,
		)
		.bind(workspaceId, nowIso, nowIso, expiresIso);

	const counterStatement = db
		.prepare("INSERT OR IGNORE INTO counters (name, value) VALUES (?, 100)")
		.bind(`task_key:${workspaceId}`);

	const pluginStatements = PLUGIN_IDS.map((id) =>
		db
			.prepare(
				`INSERT OR IGNORE INTO workspace_plugins (workspace_id, id, enabled, config_json, updated_at)
				 VALUES (?, ?, 1, '{}', ?)`,
			)
			.bind(workspaceId, id, nowIso),
	);

	const users = [
		[
			"u-deniz",
			"Deniz Kaya",
			"deniz@example.com",
			"Staff Platform Engineer",
			"Engineering",
			40,
			"DK",
		],
		[
			"u-elif",
			"Elif Demir",
			"elif@example.com",
			"Senior Backend Engineer",
			"Engineering",
			40,
			"ED",
		],
		["u-mert", "Mert Arslan", "mert@example.com", "Product Engineer", "Product", 40, "MA"],
		["u-selin", "Selin Yılmaz", "selin@example.com", "Head of Operations", "Operations", 40, "SY"],
	] as const;

	const userStatements = users.map(([id, name, email, role, department, capacity, initials]) =>
		db
			.prepare(
				`INSERT OR IGNORE INTO users
				 (id, workspace_id, name, email, role, department, weekly_capacity_hours, avatar_initials, status, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
			)
			.bind(
				`${workspaceId}-${id}`,
				workspaceId,
				name,
				email,
				role,
				department,
				capacity,
				initials,
				nowIso,
				nowIso,
			),
	);

	const tasks = [
		[
			"t-eng-42",
			"ENG-42",
			"API Auth Migration",
			"Cut over session tokens to scoped JWT verification before Q4 freeze.",
			"in_progress",
			"p0",
			"u-deniz",
			16,
			offsetIsoDate(todayIso, -2),
		],
		[
			"t-eng-47",
			"ENG-47",
			"Billing Webhook Retry",
			"Add exponential backoff and dead-letter alert for failed invoice webhooks.",
			"todo",
			"p0",
			"u-deniz",
			14,
			offsetIsoDate(todayIso, -1),
		],
		[
			"t-eng-51",
			"ENG-51",
			"Edge Rate-Limit Policy",
			"Review per-tenant burst thresholds on API gateway routes.",
			"in_review",
			"p1",
			"u-deniz",
			16,
			offsetIsoDate(todayIso, 3),
		],
		[
			"t-eng-53",
			"ENG-53",
			"D1 Index Audit",
			"Verify every foreign key and filter column uses an index.",
			"in_progress",
			"p1",
			"u-elif",
			12,
			offsetIsoDate(todayIso, 4),
		],
		[
			"t-eng-54",
			"ENG-54",
			"Audit Export CSV",
			"Generate weekly CSV export of workspace changes for finance.",
			"todo",
			"p2",
			"u-elif",
			13,
			offsetIsoDate(todayIso, 6),
		],
		[
			"t-prd-18",
			"PRD-18",
			"Onboarding Checklist Copy",
			"Refine bilingual TR/EN starter prompts for first-run executive users.",
			"in_progress",
			"p1",
			"u-mert",
			10,
			offsetIsoDate(todayIso, 2),
		],
		[
			"t-prd-21",
			"PRD-21",
			"Customer Renewal Deck",
			"Prepare Q4 renewal retention summary for enterprise accounts.",
			"backlog",
			"p2",
			"u-mert",
			12,
			offsetIsoDate(todayIso, 7),
		],
		[
			"t-ops-09",
			"OPS-09",
			"Vendor SLA Renewal",
			"Confirm uptime commitments and incident response window with cloud vendor.",
			"in_progress",
			"p0",
			"u-selin",
			15,
			offsetIsoDate(todayIso, 1),
		],
		[
			"t-ops-12",
			"OPS-12",
			"Q4 Budget Variance Note",
			"Reconcile cloud AI spend against approved department cap.",
			"todo",
			"p1",
			"u-selin",
			16,
			offsetIsoDate(todayIso, 5),
		],
		[
			"t-eng-39",
			"ENG-39",
			"Zero-Downtime Schema Rollout",
			"Completed expand-contract migration checklist for core tables.",
			"done",
			"p1",
			"u-elif",
			8,
			offsetIsoDate(todayIso, -5),
		],
		[
			"t-ops-07",
			"OPS-07",
			"Security Vendor Questionnaire",
			"Submitted annual SOC2 readiness checklist.",
			"done",
			"p2",
			"u-selin",
			6,
			offsetIsoDate(todayIso, -4),
		],
		[
			"t-prd-15",
			"PRD-15",
			"Quarterly Metrics Review",
			"Finalized executive KPI baseline for board packet.",
			"done",
			"p1",
			"u-mert",
			6,
			offsetIsoDate(todayIso, -3),
		],
	] as const;

	const taskStatements = tasks.map(
		([id, key, title, description, status, priority, assigneeId, estimatedHours, dueDate]) =>
			db
				.prepare(
					`INSERT OR IGNORE INTO tasks
					 (id, workspace_id, key, title, description, status, priority, assignee_id, estimated_hours, due_date, record_state, created_at, updated_at)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
				)
				.bind(
					`${workspaceId}-${id}`,
					workspaceId,
					key,
					title,
					description,
					status,
					priority,
					`${workspaceId}-${assigneeId}`,
					estimatedHours,
					dueDate,
					nowIso,
					nowIso,
				),
	);

	const sampleScheduleId = `${workspaceId}-sched-brief`;
	const sampleScheduleStatement = db
		.prepare(
			`INSERT OR IGNORE INTO scheduled_jobs
			 (id, workspace_id, title, prompt, access_mode, schedule_spec_json, timezone, locale,
			  status, next_run_at, last_run_at, run_count, consecutive_failures, last_error_code,
			  created_at, updated_at)
			 VALUES (?, ?, ?, ?, 'read_only', ?, 'UTC', 'en', 'paused', NULL, NULL, 0, 0, NULL, ?, ?)`,
		)
		.bind(
			sampleScheduleId,
			workspaceId,
			"Daily 09:00 Executive Briefing",
			"Summarize overdue P0 tasks, any team members above 100% weekly capacity, and today's top execution priorities. Call automation_skip_notification if there are no overdue tasks and nobody is overloaded.",
			JSON.stringify({ kind: "daily", localTime: "09:00" }),
			nowIso,
			nowIso,
		);

	const eng42Due = offsetIsoDate(todayIso, -2);
	const eng47Due = offsetIsoDate(todayIso, -1);
	const sampleInboxStatement = db
		.prepare(
			`INSERT OR IGNORE INTO inbox_items
			 (id, workspace_id, job_id, run_id, kind, severity, title, body_markdown,
			  meta_code, meta_params_json, actions_json, status, created_at, read_at)
			 VALUES (?, ?, ?, NULL, 'briefing', 'info', ?, ?, 'inbox_seed_briefing', '{}', '[]', 'unread', ?, NULL)`,
		)
		.bind(
			`${workspaceId}-inbox-welcome`,
			workspaceId,
			sampleScheduleId,
			"Morning Executive Briefing (Sample)",
			[
				"### Priority Risks",
				`- **ENG-42** (*API Auth Migration*) is overdue (due **${eng42Due}**) — P0, assigned to **Deniz Kaya**.`,
				`- **ENG-47** (*Billing Webhook Retry*) is overdue (due **${eng47Due}**) — P0, assigned to **Deniz Kaya**.`,
				"",
				"### Team Capacity",
				"- **Deniz Kaya** is at **115% workload** (46h / 40h weekly capacity) — **Critical**.",
				"- **Elif Demir** (63%), **Mert Arslan** (55%), and **Selin Yılmaz** (78%) have capacity to absorb reassigned work.",
				"",
				"*Tip: Open **Automations** to preview or resume the sample daily briefing routine.*",
			].join("\n"),
			nowIso,
		);

	await db.batch([
		workspaceStatement,
		counterStatement,
		...pluginStatements,
		...userStatements,
		...taskStatements,
		sampleScheduleStatement,
		sampleInboxStatement,
	]);
	return { seededAt: nowIso };
}
