import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import schemaSql from "../../migrations/0001_initial_schema.sql?raw";
import migration0002Sql from "../../migrations/0002_kb_document_summary.sql?raw";
import migration0003Sql from "../../migrations/0003_task_key_counter.sql?raw";
import migration0004Sql from "../../migrations/0004_workspace_isolation.sql?raw";
import migration0005Sql from "../../migrations/0005_scheduled_automations_and_inbox.sql?raw";
import { DEFAULT_WORKSPACE_ID } from "../../src/shared/constants";
import { computeMemberWorkload, getTodayUtcISO } from "../../src/shared/workload";
import { seedDemoData } from "../../src/worker/db/seed";

async function execStatements(db: D1Database, sql: string) {
	const cleaned = sql
		.split("\n")
		.filter((line) => !line.trimStart().startsWith("--"))
		.join("\n");
	const statements = cleaned
		.split(";")
		.map((s) => s.trim())
		.filter((s) => s.length > 0);
	for (const stmt of statements) {
		await db.prepare(stmt).run();
	}
}

describe("Worker health endpoint & D1 schema/seed", () => {
	beforeAll(async () => {
		await execStatements(env.DB, schemaSql);
		await execStatements(env.DB, migration0002Sql);
		await execStatements(env.DB, migration0003Sql);
		await execStatements(env.DB, migration0004Sql);
		await execStatements(env.DB, migration0005Sql);
	});

	beforeEach(async () => {
		await env.DB.batch([
			env.DB.prepare("DELETE FROM job_idempotency_keys"),
			env.DB.prepare("DELETE FROM inbox_items"),
			env.DB.prepare("DELETE FROM job_runs"),
			env.DB.prepare("DELETE FROM scheduled_jobs"),
			env.DB.prepare("DELETE FROM audit_actions"),
			env.DB.prepare("DELETE FROM kb_memories_fts_v2"),
			env.DB.prepare("DELETE FROM kb_memories_fts"),
			env.DB.prepare("DELETE FROM kb_memories"),
			env.DB.prepare("DELETE FROM kb_document_chunks_fts_v2"),
			env.DB.prepare("DELETE FROM kb_document_chunks_fts"),
			env.DB.prepare("DELETE FROM kb_document_chunks"),
			env.DB.prepare("DELETE FROM kb_documents"),
			env.DB.prepare("DELETE FROM tasks"),
			env.DB.prepare("DELETE FROM users"),
			env.DB.prepare("DELETE FROM workspace_plugins"),
			env.DB.prepare("DELETE FROM installed_plugins"),
			env.DB.prepare("DELETE FROM workspace_usage"),
			env.DB.prepare("DELETE FROM counters"),
			env.DB.prepare("DELETE FROM workspaces"),
		]);
	});

	it("returns 200 ok from GET /api/health", async () => {
		const res = await exports.default.fetch("http://localhost/api/health");
		expect(res.status).toBe(200);
		const body = (await res.json()) as { ok: boolean; env: string; db: boolean };
		expect(body.ok).toBe(true);
		expect(body.db).toBe(true);
		expect(typeof body.env).toBe("string");
	});

	it("seeds idempotently and yields exact Deniz 115% workload with 2 overdue P0 tasks", async () => {
		const fixedNow = new Date("2026-12-19T12:00:00Z");
		const todayISO = getTodayUtcISO(fixedNow);

		await seedDemoData(env.DB, DEFAULT_WORKSPACE_ID, fixedNow);
		await seedDemoData(env.DB, DEFAULT_WORKSPACE_ID, fixedNow);

		const users = await env.DB.prepare(
			"SELECT id, weekly_capacity_hours AS weeklyCapacityHours FROM users WHERE workspace_id = ? AND status = 'active'",
		)
			.bind(DEFAULT_WORKSPACE_ID)
			.all<{ id: string; weeklyCapacityHours: number }>();
		expect(users.results).toHaveLength(4);

		const plugins = await env.DB.prepare(
			"SELECT COUNT(*) AS count FROM workspace_plugins WHERE workspace_id = ? AND enabled = 1",
		)
			.bind(DEFAULT_WORKSPACE_ID)
			.first<{ count: number }>();
		expect(plugins?.count).toBe(3);

		const tasks = await env.DB.prepare(
			`SELECT assignee_id AS assigneeId, status, priority,
			        estimated_hours AS estimatedHours, due_date AS dueDate, record_state AS recordState
			 FROM tasks WHERE workspace_id = ? AND record_state = 'active'`,
		)
			.bind(DEFAULT_WORKSPACE_ID)
			.all<{
				assigneeId: string | null;
				status: "backlog" | "todo" | "in_progress" | "in_review" | "done" | "cancelled";
				priority: "p0" | "p1" | "p2" | "p3";
				estimatedHours: number;
				dueDate: string | null;
				recordState: "active" | "deleted";
			}>();

		const denizId = `${DEFAULT_WORKSPACE_ID}-u-deniz`;
		const deniz = users.results.find((u) => u.id === denizId);
		if (!deniz) {
			throw new Error(`Expected seeded user ${denizId}`);
		}
		const wl = computeMemberWorkload(deniz, tasks.results, todayISO);
		expect(wl.workloadPct).toBe(115);
		expect(wl.overdueP0Count).toBe(2);
		expect(wl.band).toBe("critical");
	});
});
