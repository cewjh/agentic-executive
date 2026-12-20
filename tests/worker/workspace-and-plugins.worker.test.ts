import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import schemaSql from "../../migrations/0001_initial_schema.sql?raw";
import migration0002Sql from "../../migrations/0002_kb_document_summary.sql?raw";
import type {
	DeleteUserPreview,
	PluginSummary,
	TaskWithDerived,
	User,
	WorkloadResponse,
} from "../../src/shared/types";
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

async function apiJson<T>(path: string, init?: RequestInit): Promise<{ status: number; body: T }> {
	const res = await exports.default.fetch(`http://localhost${path}`, init);
	const body = (await res.json()) as T;
	return { status: res.status, body };
}

describe("Plugins registry & Workspace Hub API", () => {
	beforeAll(async () => {
		await execStatements(env.DB, schemaSql);
		await execStatements(env.DB, migration0002Sql);
	});

	beforeEach(async () => {
		await env.DB.batch([
			env.DB.prepare("DELETE FROM audit_actions"),
			env.DB.prepare("DELETE FROM kb_memories_fts"),
			env.DB.prepare("DELETE FROM kb_memories"),
			env.DB.prepare("DELETE FROM kb_document_chunks_fts"),
			env.DB.prepare("DELETE FROM kb_document_chunks"),
			env.DB.prepare("DELETE FROM kb_documents"),
			env.DB.prepare("DELETE FROM tasks"),
			env.DB.prepare("DELETE FROM users"),
			env.DB.prepare("DELETE FROM installed_plugins"),
		]);
		await seedDemoData(env.DB);
	});

	it("lists 3 plugins with graceful missing_api_key for web-research and toggles state", async () => {
		const initial = await apiJson<{ plugins: PluginSummary[] }>("/api/plugins");
		expect(initial.status).toBe(200);
		expect(initial.body.plugins).toHaveLength(3);
		const web = initial.body.plugins.find((p) => p.id === "web-research");
		expect(web?.availability.status).toBe("missing_api_key");
		expect(web?.enabled).toBe(true);

		const patched = await apiJson<{ plugin: PluginSummary }>("/api/plugins/workspace-hub", {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ enabled: false }),
		});
		expect(patched.status).toBe(200);
		expect(patched.body.plugin.enabled).toBe(false);

		const after = await apiJson<{ plugins: PluginSummary[] }>("/api/plugins");
		expect(after.body.plugins.find((p) => p.id === "workspace-hub")?.enabled).toBe(false);
	});

	it("computes live workload summary and overdue filters from seeded data", async () => {
		const wl = await apiJson<WorkloadResponse>("/api/workspace/workload");
		expect(wl.status).toBe(200);
		const deniz = wl.body.members.find((m) => m.userId === "u-deniz");
		expect(deniz?.workloadPct).toBe(115);
		expect(deniz?.overdueP0Count).toBe(2);
		expect(deniz?.band).toBe("critical");
		expect(wl.body.summary.totalOverdueP0).toBe(2);
		expect(wl.body.summary.overloadedCount).toBe(1);

		const overdue = await apiJson<{ tasks: TaskWithDerived[] }>(
			"/api/workspace/tasks?overdueOnly=true",
		);
		expect(overdue.status).toBe(200);
		expect(overdue.body.tasks.length).toBeGreaterThanOrEqual(2);
		expect(overdue.body.tasks.every((t) => t.isOverdue)).toBe(true);
	});

	it("supports user CRUD and rejects duplicate emails with 409", async () => {
		const created = await apiJson<{ user: User; auditId: string }>("/api/workspace/users", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				name: "İpek Aydın",
				email: "IPEK@example.com",
				role: "Product Manager",
				department: "Product",
				weeklyCapacityHours: 40,
			}),
		});
		expect(created.status).toBe(201);
		expect(created.body.user.email).toBe("ipek@example.com");
		expect(created.body.user.avatarInitials).toBe("İA");

		const dup = await apiJson<{ ok: false; error: string }>("/api/workspace/users", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				name: "Duplicate",
				email: "ipek@example.com",
				role: "Engineer",
				department: "Engineering",
			}),
		});
		expect(dup.status).toBe(409);
		expect(dup.body.error).toBe("email_already_exists");
	});

	it("supports task CRUD, soft-delete, 1-click undo, and rejects double undo", async () => {
		const created = await apiJson<{ task: TaskWithDerived; auditId: string }>(
			"/api/workspace/tasks",
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					title: "Verify undo receipt",
					priority: "p1",
					status: "todo",
					assigneeId: "u-mert",
					estimatedHours: 6,
				}),
			},
		);
		expect(created.status).toBe(201);
		const taskId = created.body.task.id;

		const updated = await apiJson<{ task: TaskWithDerived; auditId: string }>(
			`/api/workspace/tasks/${taskId}`,
			{
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ status: "in_progress" }),
			},
		);
		expect(updated.status).toBe(200);
		expect(updated.body.task.status).toBe("in_progress");

		const deleted = await apiJson<{ task: TaskWithDerived; auditId: string }>(
			`/api/workspace/tasks/${taskId}`,
			{ method: "DELETE" },
		);
		expect(deleted.status).toBe(200);

		const listAfterDelete = await apiJson<{ tasks: TaskWithDerived[] }>("/api/workspace/tasks");
		expect(listAfterDelete.body.tasks.some((t) => t.id === taskId)).toBe(false);

		const undo = await apiJson<{ ok: true }>(`/api/workspace/undo/${deleted.body.auditId}`, {
			method: "POST",
		});
		expect(undo.status).toBe(200);

		const listAfterUndo = await apiJson<{ tasks: TaskWithDerived[] }>("/api/workspace/tasks");
		expect(listAfterUndo.body.tasks.some((t) => t.id === taskId)).toBe(true);

		const secondUndo = await apiJson<{ ok: false; error: string }>(
			`/api/workspace/undo/${deleted.body.auditId}`,
			{ method: "POST" },
		);
		expect(secondUndo.status).toBe(409);
		expect(secondUndo.body.error).toBe("already_undone");
	});

	it("returns Tier-3 delete preview blast radius, supports reversible reassign & archive, and blocks undo on hard delete", async () => {
		const preview = await apiJson<DeleteUserPreview>("/api/workspace/users/u-deniz/delete-preview");
		expect(preview.status).toBe(200);
		expect(preview.body.activeTaskCount).toBe(3);
		expect(preview.body.overdueP0Tasks).toHaveLength(2);
		expect(preview.body.totalEstimatedHours).toBe(46);
		expect(preview.body.suggestedReassignees[0]?.userId).toBe("u-mert");

		const reassigned = await apiJson<{
			user: User;
			affectedTaskIds: string[];
			auditId: string;
			reversible: boolean;
		}>("/api/workspace/users/u-deniz/remove", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ mode: "reassign_and_archive", reassignToUserId: "u-mert" }),
		});
		expect(reassigned.status).toBe(200);
		expect(reassigned.body.reversible).toBe(true);
		expect(reassigned.body.affectedTaskIds).toHaveLength(3);

		const undoReassign = await apiJson<{ ok: true }>(
			`/api/workspace/undo/${reassigned.body.auditId}`,
			{ method: "POST" },
		);
		expect(undoReassign.status).toBe(200);

		const hardDeleted = await apiJson<{ auditId: string; reversible: boolean }>(
			"/api/workspace/users/u-deniz/remove",
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ mode: "hard_delete" }),
			},
		);
		expect(hardDeleted.status).toBe(200);
		expect(hardDeleted.body.reversible).toBe(false);

		const blockedUndo = await apiJson<{ ok: false; error: string }>(
			`/api/workspace/undo/${hardDeleted.body.auditId}`,
			{ method: "POST" },
		);
		expect(blockedUndo.status).toBe(409);
		expect(blockedUndo.body.error).toBe("irreversible_action");
	});

	it("validates payloads with 400 and guards POST /api/workspace/seed in non-empty prod", async () => {
		const badTask = await apiJson<{ ok: false; error: string }>("/api/workspace/tasks", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ title: "" }),
		});
		expect(badTask.status).toBe(400);
		expect(badTask.body.error).toBe("invalid_body");

		const dupKey1 = await apiJson<{ task: TaskWithDerived }>("/api/workspace/tasks", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ key: "DUP-1", title: "First" }),
		});
		expect(dupKey1.status).toBe(201);

		const dupKey2 = await apiJson<{ ok: false; error: string }>("/api/workspace/tasks", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ key: "DUP-1", title: "Second" }),
		});
		expect(dupKey2.status).toBe(409);
		expect(dupKey2.body.error).toBe("key_already_exists");

		const seedGuard = await apiJson<{ ok: false; error: string }>("/api/workspace/seed", {
			method: "POST",
		});
		expect(seedGuard.status).toBe(403);
		expect(seedGuard.body.error).toBe("seed_forbidden_in_nonempty_prod");
	});
});
