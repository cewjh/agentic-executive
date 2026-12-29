import { env } from "cloudflare:workers";
import { MockLanguageModelV4 } from "ai/test";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import schemaSql from "../../migrations/0001_initial_schema.sql?raw";
import migration0002Sql from "../../migrations/0002_kb_document_summary.sql?raw";
import migration0003Sql from "../../migrations/0003_task_key_counter.sql?raw";
import migration0004Sql from "../../migrations/0004_workspace_isolation.sql?raw";
import migration0005Sql from "../../migrations/0005_scheduled_automations_and_inbox.sql?raw";
import {
	MAX_ACTIVE_SCHEDULES_PER_WORKSPACE,
	MAX_DAILY_SCHEDULED_RUNS,
	MAX_TOTAL_SCHEDULES_PER_WORKSPACE,
	SCHEDULE_CIRCUIT_BREAKER_FAILURES,
} from "../../src/shared/constants";
import type { InboxItem, JobRun, ScheduledJob } from "../../src/shared/types";
import { createScheduleTools } from "../../src/worker/agent/tools/schedule-tools";
import { getUtcDayString } from "../../src/worker/db/queries";
import type { AppEnv } from "../../src/worker/env";
import worker from "../../src/worker/index";
import { executeScheduledJob } from "../../src/worker/scheduling/runner";
import { createInboxItem, createScheduledJob } from "../../src/worker/scheduling/service";

// Omit WorkspaceHubAgent binding in API tests so notifyWorkspaceHub safely no-ops
// without spawning live DO instances during HTTP/runner assertions.
const TEST_ENV: AppEnv = {
	...env,
	ENVIRONMENT: "local",
	WorkspaceHubAgent: undefined,
};

function createMockCtx(): ExecutionContext {
	return {
		waitUntil: () => {},
		passThroughOnException: () => {},
		props: {},
	} as unknown as ExecutionContext;
}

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

let sessionIpCounter = 100;

async function bootstrapSession(
	runtimeEnv: AppEnv = TEST_ENV,
): Promise<{ workspaceId: string; cookie: string }> {
	sessionIpCounter += 1;
	const res = await worker.fetch(
		new Request("http://localhost/api/session", {
			headers: { "cf-connecting-ip": `203.0.113.${sessionIpCounter}` },
		}),
		runtimeEnv,
		createMockCtx(),
	);
	expect(res.status).toBe(200);
	const setCookie = res.headers.get("set-cookie");
	if (!setCookie) throw new Error("Expected Set-Cookie from /api/session");
	const cookie = setCookie.split(";")[0] ?? "";
	const body = (await res.json()) as { workspaceId: string };
	return { workspaceId: body.workspaceId, cookie };
}

function makeTextResult(text: string) {
	return {
		content: [{ type: "text" as const, text }],
		finishReason: { unified: "stop" as const, raw: "stop" },
		usage: {
			inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
			outputTokens: { total: 5, text: 5, reasoning: 0 },
		},
		warnings: [],
	};
}

function makeToolCallResult(toolCallId: string, toolName: string, input: Record<string, unknown>) {
	return {
		content: [
			{
				type: "tool-call" as const,
				toolCallId,
				toolName,
				input: JSON.stringify(input),
			},
		],
		finishReason: { unified: "tool-calls" as const, raw: "tool-calls" },
		usage: {
			inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
			outputTokens: { total: 5, text: 5, reasoning: 0 },
		},
		warnings: [],
	};
}

describe("Scheduled Automations & Executive Inbox (Worker D1 Integration)", () => {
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
			env.DB.prepare("DELETE FROM tasks"),
			env.DB.prepare("DELETE FROM users"),
			env.DB.prepare("DELETE FROM workspace_plugins"),
			env.DB.prepare("DELETE FROM installed_plugins"),
			env.DB.prepare("DELETE FROM workspace_usage"),
			env.DB.prepare("DELETE FROM counters"),
			env.DB.prepare("DELETE FROM workspaces"),
		]);
	});

	describe("1. Auth & CSRF origin guards", () => {
		it("requires session cookie (401) and rejects cross-origin mutating requests (403)", async () => {
			for (const path of ["/api/schedules", "/api/inbox"]) {
				const res = await worker.fetch(
					new Request(`http://localhost${path}`),
					TEST_ENV,
					createMockCtx(),
				);
				expect(res.status).toBe(401);
				expect(await res.json()).toEqual({ ok: false, error: "session_required" });
			}

			const session = await bootstrapSession();
			const csrfSchedule = await worker.fetch(
				new Request("http://localhost/api/schedules", {
					method: "POST",
					headers: {
						Cookie: session.cookie,
						Origin: "https://evil.example",
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						title: "Evil",
						prompt: "Run",
						accessMode: "read_only",
						schedule: { kind: "daily", localTime: "09:00" },
					}),
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(csrfSchedule.status).toBe(403);
			expect(await csrfSchedule.json()).toEqual({ ok: false, error: "forbidden_origin" });

			const csrfInbox = await worker.fetch(
				new Request("http://localhost/api/inbox/mark-all-read", {
					method: "POST",
					headers: {
						Cookie: session.cookie,
						Origin: "https://evil.example",
					},
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(csrfInbox.status).toBe(403);
			expect(await csrfInbox.json()).toEqual({ ok: false, error: "forbidden_origin" });
		});
	});

	describe("2. /api/schedules CRUD, limits & cross-tenant isolation", () => {
		it("supports POST/GET/PATCH/DELETE and isolates tenants across all operations", async () => {
			const wsA = await bootstrapSession();
			const wsB = await bootstrapSession();

			// Create in wsA
			const createRes = await worker.fetch(
				new Request("http://localhost/api/schedules", {
					method: "POST",
					headers: { Cookie: wsA.cookie, "Content-Type": "application/json" },
					body: JSON.stringify({
						title: "Morning Ops Brief",
						prompt: "Summarize overdue tasks.",
						accessMode: "read_only",
						timezone: "Europe/Istanbul",
						locale: "en",
						schedule: { kind: "daily", localTime: "09:00" },
					}),
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(createRes.status).toBe(201);
			const created = (await createRes.json()) as { ok: true; job: ScheduledJob };
			expect(created.ok).toBe(true);
			expect(created.job.title).toBe("Morning Ops Brief");
			expect(created.job.status).toBe("active");
			expect(created.job.upcomingRuns).toHaveLength(3);

			const jobId = created.job.id;

			// wsA can list and inspect
			const listA = await worker.fetch(
				new Request("http://localhost/api/schedules", { headers: { Cookie: wsA.cookie } }),
				TEST_ENV,
				createMockCtx(),
			);
			expect(listA.status).toBe(200);
			const listABody = (await listA.json()) as { ok: true; jobs: ScheduledJob[] };
			expect(listABody.jobs.some((j) => j.id === jobId)).toBe(true);

			const detailA = await worker.fetch(
				new Request(`http://localhost/api/schedules/${jobId}`, {
					headers: { Cookie: wsA.cookie },
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(detailA.status).toBe(200);
			const detailABody = (await detailA.json()) as {
				ok: true;
				job: ScheduledJob;
				runs: JobRun[];
			};
			expect(detailABody.job.id).toBe(jobId);
			expect(detailABody.runs).toEqual([]);

			// wsB cannot list, read, patch, run, or delete wsA's job
			const listB = await worker.fetch(
				new Request("http://localhost/api/schedules", { headers: { Cookie: wsB.cookie } }),
				TEST_ENV,
				createMockCtx(),
			);
			const listBBody = (await listB.json()) as { ok: true; jobs: ScheduledJob[] };
			expect(listBBody.jobs.some((j) => j.id === jobId)).toBe(false);

			expect(
				(
					await worker.fetch(
						new Request(`http://localhost/api/schedules/${jobId}`, {
							headers: { Cookie: wsB.cookie },
						}),
						TEST_ENV,
						createMockCtx(),
					)
				).status,
			).toBe(404);

			expect(
				(
					await worker.fetch(
						new Request(`http://localhost/api/schedules/${jobId}`, {
							method: "PATCH",
							headers: { Cookie: wsB.cookie, "Content-Type": "application/json" },
							body: JSON.stringify({ status: "paused" }),
						}),
						TEST_ENV,
						createMockCtx(),
					)
				).status,
			).toBe(404);

			expect(
				(
					await worker.fetch(
						new Request(`http://localhost/api/schedules/${jobId}/run`, {
							method: "POST",
							headers: { Cookie: wsB.cookie, "Content-Type": "application/json" },
							body: JSON.stringify({ dryRun: true }),
						}),
						TEST_ENV,
						createMockCtx(),
					)
				).status,
			).toBe(404);

			expect(
				(
					await worker.fetch(
						new Request(`http://localhost/api/schedules/${jobId}`, {
							method: "DELETE",
							headers: { Cookie: wsB.cookie },
						}),
						TEST_ENV,
						createMockCtx(),
					)
				).status,
			).toBe(404);

			// wsA can PATCH and DELETE
			const patchA = await worker.fetch(
				new Request(`http://localhost/api/schedules/${jobId}`, {
					method: "PATCH",
					headers: { Cookie: wsA.cookie, "Content-Type": "application/json" },
					body: JSON.stringify({ title: "Updated Brief", status: "paused" }),
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(patchA.status).toBe(200);
			const patchABody = (await patchA.json()) as { ok: true; job: ScheduledJob };
			expect(patchABody.job.title).toBe("Updated Brief");
			expect(patchABody.job.status).toBe("paused");
			expect(patchABody.job.nextRunAt).toBeNull();

			const delA = await worker.fetch(
				new Request(`http://localhost/api/schedules/${jobId}`, {
					method: "DELETE",
					headers: { Cookie: wsA.cookie },
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(delA.status).toBe(200);
			expect(await delA.json()).toEqual({ ok: true, id: jobId });

			const afterDel = await worker.fetch(
				new Request(`http://localhost/api/schedules/${jobId}`, {
					headers: { Cookie: wsA.cookie },
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(afterDel.status).toBe(404);
		});

		it("enforces MAX_ACTIVE_SCHEDULES_PER_WORKSPACE (5) and MAX_TOTAL_SCHEDULES_PER_WORKSPACE (15)", async () => {
			const ws = await bootstrapSession();
			// Seed demo creates 1 paused schedule; clear it first for exact counting
			await env.DB.prepare("DELETE FROM scheduled_jobs WHERE workspace_id = ?")
				.bind(ws.workspaceId)
				.run();

			// Create 5 active schedules
			for (let i = 0; i < MAX_ACTIVE_SCHEDULES_PER_WORKSPACE; i += 1) {
				const res = await worker.fetch(
					new Request("http://localhost/api/schedules", {
						method: "POST",
						headers: { Cookie: ws.cookie, "Content-Type": "application/json" },
						body: JSON.stringify({
							title: `Active ${i}`,
							prompt: "Report status.",
							accessMode: "read_only",
							schedule: { kind: "daily", localTime: "09:00" },
						}),
					}),
					TEST_ENV,
					createMockCtx(),
				);
				expect(res.status).toBe(201);
			}

			// 6th active schedule rejected with 409
			const overflowActive = await worker.fetch(
				new Request("http://localhost/api/schedules", {
					method: "POST",
					headers: { Cookie: ws.cookie, "Content-Type": "application/json" },
					body: JSON.stringify({
						title: "Active Overflow",
						prompt: "Report status.",
						accessMode: "read_only",
						schedule: { kind: "daily", localTime: "09:00" },
					}),
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(overflowActive.status).toBe(409);
			expect(await overflowActive.json()).toEqual({ ok: false, error: "MAX_ACTIVE_SCHEDULES" });

			// Remaining 10 slots can be filled as paused
			for (let i = MAX_ACTIVE_SCHEDULES_PER_WORKSPACE; i < MAX_TOTAL_SCHEDULES_PER_WORKSPACE; i++) {
				const res = await worker.fetch(
					new Request("http://localhost/api/schedules", {
						method: "POST",
						headers: { Cookie: ws.cookie, "Content-Type": "application/json" },
						body: JSON.stringify({
							title: `Paused ${i}`,
							prompt: "Report status.",
							accessMode: "read_only",
							startPaused: true,
							schedule: { kind: "daily", localTime: "09:00" },
						}),
					}),
					TEST_ENV,
					createMockCtx(),
				);
				expect(res.status).toBe(201);
			}

			// 16th total schedule rejected with 409
			const overflowTotal = await worker.fetch(
				new Request("http://localhost/api/schedules", {
					method: "POST",
					headers: { Cookie: ws.cookie, "Content-Type": "application/json" },
					body: JSON.stringify({
						title: "Total Overflow",
						prompt: "Report status.",
						accessMode: "read_only",
						startPaused: true,
						schedule: { kind: "daily", localTime: "09:00" },
					}),
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(overflowTotal.status).toBe(409);
			expect(await overflowTotal.json()).toEqual({ ok: false, error: "MAX_TOTAL_SCHEDULES" });
		});

		it("maps daily scheduled run quota exhaustion on POST /api/schedules/:id/run to 429", async () => {
			const ws = await bootstrapSession();
			const job = await createScheduledJob(env.DB, ws.workspaceId, {
				title: "Quota Test Job",
				prompt: "Check tasks",
				accessMode: "read_only",
				schedule: { kind: "daily", localTime: "09:00" },
			});
			const day = getUtcDayString(new Date());
			await env.DB.prepare(
				`INSERT INTO workspace_usage (workspace_id, day, chat_turns, kb_uploads, scheduled_runs)
				 VALUES (?, ?, 0, 0, ?)
				 ON CONFLICT(workspace_id, day) DO UPDATE SET scheduled_runs = excluded.scheduled_runs`,
			)
				.bind(ws.workspaceId, day, MAX_DAILY_SCHEDULED_RUNS)
				.run();

			const runRes = await worker.fetch(
				new Request(`http://localhost/api/schedules/${job.id}/run`, {
					method: "POST",
					headers: { Cookie: ws.cookie, "Content-Type": "application/json" },
					body: JSON.stringify({ dryRun: false }),
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(runRes.status).toBe(429);
			const body = (await runRes.json()) as {
				ok: false;
				error: string;
				result: { status: string; errorCode: string };
			};
			expect(body.ok).toBe(false);
			expect(body.error).toBe("DAILY_SCHEDULED_RUN_QUOTA");
			expect(body.result.status).toBe("failed");
		});
	});

	describe("3. /api/inbox filtering, updates, mark-all-read & isolation", () => {
		it("filters by status, kind, limit, updates status, marks all read, and isolates tenants", async () => {
			const wsA = await bootstrapSession();
			const wsB = await bootstrapSession();

			// Clear seeded welcome briefing for deterministic assertions
			await env.DB.prepare("DELETE FROM inbox_items WHERE workspace_id IN (?, ?)")
				.bind(wsA.workspaceId, wsB.workspaceId)
				.run();

			const item1 = await createInboxItem(env.DB, {
				workspaceId: wsA.workspaceId,
				kind: "briefing",
				severity: "info",
				title: "Briefing 1",
				bodyMarkdown: "Body 1",
				now: new Date("2026-12-28T09:00:00Z"),
			});
			const item2 = await createInboxItem(env.DB, {
				workspaceId: wsA.workspaceId,
				kind: "alert",
				severity: "danger",
				title: "Alert 1",
				bodyMarkdown: "Urgent!",
				now: new Date("2026-12-28T10:00:00Z"),
			});
			await createInboxItem(env.DB, {
				workspaceId: wsA.workspaceId,
				kind: "action_receipt",
				severity: "info",
				title: "Receipt 1",
				bodyMarkdown: "Updated 1 task",
				status: "read",
				now: new Date("2026-12-28T11:00:00Z"),
			});

			// Filter all with counts
			const allRes = await worker.fetch(
				new Request("http://localhost/api/inbox?status=all&kind=all&limit=2", {
					headers: { Cookie: wsA.cookie },
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(allRes.status).toBe(200);
			const allBody = (await allRes.json()) as {
				ok: true;
				items: InboxItem[];
				counts: { unreadPassive: number; unreadAlert: number };
			};
			expect(allBody.items).toHaveLength(2);
			expect(allBody.counts).toEqual({ unreadPassive: 1, unreadAlert: 1 });

			// Filter by kind=alert & status=unread
			const alertRes = await worker.fetch(
				new Request("http://localhost/api/inbox?status=unread&kind=alert", {
					headers: { Cookie: wsA.cookie },
				}),
				TEST_ENV,
				createMockCtx(),
			);
			const alertBody = (await alertRes.json()) as { ok: true; items: InboxItem[] };
			expect(alertBody.items).toHaveLength(1);
			expect(alertBody.items[0]?.id).toBe(item2.id);

			// Invalid filter rejected
			const badFilter = await worker.fetch(
				new Request("http://localhost/api/inbox?status=bogus", {
					headers: { Cookie: wsA.cookie },
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(badFilter.status).toBe(400);

			// Cross-tenant isolation: wsB cannot patch wsA's item
			const crossPatch = await worker.fetch(
				new Request(`http://localhost/api/inbox/${item1.id}`, {
					method: "PATCH",
					headers: { Cookie: wsB.cookie, "Content-Type": "application/json" },
					body: JSON.stringify({ status: "archived" }),
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(crossPatch.status).toBe(404);

			// wsA patches item1 to archived
			const patchRes = await worker.fetch(
				new Request(`http://localhost/api/inbox/${item1.id}`, {
					method: "PATCH",
					headers: { Cookie: wsA.cookie, "Content-Type": "application/json" },
					body: JSON.stringify({ status: "archived" }),
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(patchRes.status).toBe(200);
			const patchBody = (await patchRes.json()) as { ok: true; item: InboxItem };
			expect(patchBody.item.status).toBe("archived");

			// Mark all read clears remaining unread alert
			const markAll = await worker.fetch(
				new Request("http://localhost/api/inbox/mark-all-read", {
					method: "POST",
					headers: { Cookie: wsA.cookie },
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(markAll.status).toBe(200);

			const afterRes = await worker.fetch(
				new Request("http://localhost/api/inbox?status=unread", {
					headers: { Cookie: wsA.cookie },
				}),
				TEST_ENV,
				createMockCtx(),
			);
			const afterBody = (await afterRes.json()) as {
				ok: true;
				items: InboxItem[];
				counts: { unreadPassive: number; unreadAlert: number };
			};
			expect(afterBody.items).toHaveLength(0);
			expect(afterBody.counts).toEqual({ unreadPassive: 0, unreadAlert: 0 });
		});
	});

	describe("4. executeScheduledJob against real D1", () => {
		it("enforces DAILY_SCHEDULED_RUN_QUOTA and writes failed run + warn alert", async () => {
			const ws = await bootstrapSession();
			const now = new Date("2026-12-29T10:00:00.000Z");
			const day = getUtcDayString(now);

			const job = await createScheduledJob(
				env.DB,
				ws.workspaceId,
				{
					title: "Hourly Check",
					prompt: "Inspect overdue work.",
					accessMode: "read_only",
					schedule: { kind: "daily", localTime: "10:00" },
				},
				now,
			);

			await env.DB.prepare(
				`INSERT INTO workspace_usage (workspace_id, day, chat_turns, kb_uploads, scheduled_runs)
				 VALUES (?, ?, 0, 0, ?)
				 ON CONFLICT(workspace_id, day) DO UPDATE SET scheduled_runs = excluded.scheduled_runs`,
			)
				.bind(ws.workspaceId, day, MAX_DAILY_SCHEDULED_RUNS)
				.run();

			const result = await executeScheduledJob(TEST_ENV, {
				workspaceId: ws.workspaceId,
				jobId: job.id,
				triggerType: "manual",
				now,
			});

			expect(result.status).toBe("failed");
			expect(result.errorCode).toBe("DAILY_SCHEDULED_RUN_QUOTA");

			const run = await env.DB.prepare("SELECT status, error_code FROM job_runs WHERE id = ?")
				.bind(result.runId)
				.first<{ status: string; error_code: string }>();
			expect(run).toEqual({ status: "failed", error_code: "DAILY_SCHEDULED_RUN_QUOTA" });

			const alert = await env.DB.prepare(
				"SELECT kind, severity, meta_code FROM inbox_items WHERE id = ?",
			)
				.bind(result.inboxItemId)
				.first<{ kind: string; severity: string; meta_code: string }>();
			expect(alert).toEqual({
				kind: "alert",
				severity: "warn",
				meta_code: "inbox_alert_quota_exceeded",
			});
		});

		it("emits warn alert with executed action receipts on partial-write-then-throw", async () => {
			const ws = await bootstrapSession();
			const now = new Date("2026-12-29T10:00:00.000Z");

			const job = await createScheduledJob(
				env.DB,
				ws.workspaceId,
				{
					title: "Auto-Create & Fail",
					prompt: "Create a follow-up task then summarize.",
					accessMode: "read_write",
					schedule: { kind: "daily", localTime: "10:00" },
				},
				now,
			);

			let step = 0;
			const failingAfterWriteModel = new MockLanguageModelV4({
				doGenerate: async () => {
					step += 1;
					if (step === 1) {
						return makeToolCallResult("call-1", "workspace_upsert_task", {
							title: "Created Before Boom",
							status: "todo",
							priority: "p1",
						});
					}
					throw new Error("Simulated LLM boom after write");
				},
			});

			const result = await executeScheduledJob(TEST_ENV, {
				workspaceId: ws.workspaceId,
				jobId: job.id,
				triggerType: "manual",
				now,
				modelOverride: failingAfterWriteModel,
			});

			expect(result.status).toBe("failed");
			expect(result.autoPaused).toBe(false);
			expect(result.actions).toHaveLength(1);
			expect(result.actions?.[0]?.toolName).toBe("workspace_upsert_task");

			const alert = await env.DB.prepare(
				"SELECT kind, severity, meta_code, actions_json FROM inbox_items WHERE id = ?",
			)
				.bind(result.inboxItemId)
				.first<{ kind: string; severity: string; meta_code: string; actions_json: string }>();
			expect(alert?.kind).toBe("alert");
			expect(alert?.severity).toBe("warn");
			expect(alert?.meta_code).toBe("inbox_alert_partial_failure");
			expect(JSON.parse(alert?.actions_json ?? "[]")).toHaveLength(1);
		});

		it("performs zero DB writes when dry_run model throws", async () => {
			const ws = await bootstrapSession();
			const now = new Date("2026-12-29T10:00:00.000Z");

			const job = await createScheduledJob(
				env.DB,
				ws.workspaceId,
				{
					title: "Dry Run Crash",
					prompt: "Preview overdue tasks.",
					accessMode: "read_only",
					schedule: { kind: "daily", localTime: "10:00" },
				},
				now,
			);

			const inboxBefore = await env.DB.prepare(
				"SELECT COUNT(*) AS count FROM inbox_items WHERE workspace_id = ?",
			)
				.bind(ws.workspaceId)
				.first<{ count: number }>();

			const throwingModel = new MockLanguageModelV4({
				doGenerate: async () => {
					throw new Error("Dry run exploded");
				},
			});

			const result = await executeScheduledJob(TEST_ENV, {
				workspaceId: ws.workspaceId,
				jobId: job.id,
				triggerType: "dry_run",
				now,
				modelOverride: throwingModel,
			});

			expect(result.status).toBe("failed");
			expect(result.triggerType).toBe("dry_run");

			const runsCount = await env.DB.prepare(
				"SELECT COUNT(*) AS count FROM job_runs WHERE job_id = ?",
			)
				.bind(job.id)
				.first<{ count: number }>();
			expect(runsCount?.count).toBe(0);

			const inboxAfter = await env.DB.prepare(
				"SELECT COUNT(*) AS count FROM inbox_items WHERE workspace_id = ?",
			)
				.bind(ws.workspaceId)
				.first<{ count: number }>();
			expect(inboxAfter?.count).toBe(inboxBefore?.count);

			const updatedJob = await env.DB.prepare(
				"SELECT run_count, consecutive_failures, status FROM scheduled_jobs WHERE id = ?",
			)
				.bind(job.id)
				.first<{ run_count: number; consecutive_failures: number; status: string }>();
			expect(updatedJob).toEqual({
				run_count: 0,
				consecutive_failures: 0,
				status: "active",
			});

			const usage = await env.DB.prepare(
				"SELECT scheduled_runs FROM workspace_usage WHERE workspace_id = ? AND day = ?",
			)
				.bind(ws.workspaceId, getUtcDayString(now))
				.first<{ scheduled_runs: number }>();
			expect(usage?.scheduled_runs ?? 0).toBe(0);
		});

		it("deduplicates scheduled runs using SHA-256 idempotency key in D1", async () => {
			const ws = await bootstrapSession();
			const now = new Date("2026-12-29T10:00:00.000Z");
			const scheduledForIso = "2026-12-29T10:00:00.000Z";

			const job = await createScheduledJob(
				env.DB,
				ws.workspaceId,
				{
					title: "Idempotent Brief",
					prompt: "Write a short briefing.",
					accessMode: "read_only",
					schedule: { kind: "daily", localTime: "10:00" },
				},
				now,
			);

			const okModel = new MockLanguageModelV4({
				doGenerate: async () => makeTextResult("All clear."),
			});

			const first = await executeScheduledJob(TEST_ENV, {
				workspaceId: ws.workspaceId,
				jobId: job.id,
				triggerType: "scheduled",
				scheduledForIso,
				now,
				modelOverride: okModel,
			});
			expect(first.status).toBe("completed");

			const second = await executeScheduledJob(TEST_ENV, {
				workspaceId: ws.workspaceId,
				jobId: job.id,
				triggerType: "scheduled",
				scheduledForIso,
				now,
				modelOverride: okModel,
			});
			expect(second.status).toBe("deduplicated");

			const runsCount = await env.DB.prepare(
				"SELECT COUNT(*) AS count FROM job_runs WHERE job_id = ?",
			)
				.bind(job.id)
				.first<{ count: number }>();
			expect(runsCount?.count).toBe(1);
		});

		it("auto-pauses job and emits danger alert after 3 consecutive failures (circuit breaker)", async () => {
			const ws = await bootstrapSession();
			const now = new Date("2026-12-29T10:00:00.000Z");

			const job = await createScheduledJob(
				env.DB,
				ws.workspaceId,
				{
					title: "Flaky Automation",
					prompt: "Do something flaky.",
					accessMode: "read_only",
					schedule: { kind: "daily", localTime: "10:00" },
				},
				now,
			);

			const failingModel = new MockLanguageModelV4({
				doGenerate: async () => {
					throw new Error("Upstream failure");
				},
			});

			for (let i = 1; i < SCHEDULE_CIRCUIT_BREAKER_FAILURES; i += 1) {
				const res = await executeScheduledJob(TEST_ENV, {
					workspaceId: ws.workspaceId,
					jobId: job.id,
					triggerType: "manual",
					now,
					modelOverride: failingModel,
				});
				expect(res.status).toBe("failed");
				expect(res.autoPaused).toBe(false);
			}

			const third = await executeScheduledJob(TEST_ENV, {
				workspaceId: ws.workspaceId,
				jobId: job.id,
				triggerType: "manual",
				now,
				modelOverride: failingModel,
			});
			expect(third.status).toBe("failed");
			expect(third.autoPaused).toBe(true);

			const jobRow = await env.DB.prepare(
				"SELECT status, next_run_at, consecutive_failures FROM scheduled_jobs WHERE id = ?",
			)
				.bind(job.id)
				.first<{ status: string; next_run_at: string | null; consecutive_failures: number }>();
			expect(jobRow).toEqual({
				status: "auto_paused",
				next_run_at: null,
				consecutive_failures: SCHEDULE_CIRCUIT_BREAKER_FAILURES,
			});

			const alert = await env.DB.prepare(
				"SELECT kind, severity, meta_code FROM inbox_items WHERE id = ?",
			)
				.bind(third.inboxItemId)
				.first<{ kind: string; severity: string; meta_code: string }>();
			expect(alert).toEqual({
				kind: "alert",
				severity: "danger",
				meta_code: "inbox_alert_auto_paused",
			});
		});
	});

	describe("5. createScheduleTools normalization (delayMinutes & localDateTime)", () => {
		it("normalizes delayMinutes and localDateTime to canonical UTC in D1 and returns Europe/Istanbul humanSchedule", async () => {
			vi.useFakeTimers();
			try {
				vi.setSystemTime(new Date("2026-12-29T11:34:00.000Z"));
				const ws = await bootstrapSession();
				const tools = createScheduleTools(TEST_ENV, {
					workspaceId: ws.workspaceId,
					locale: "tr",
					defaultTimeZone: "Europe/Istanbul",
				});

				const createDelay = (await tools.schedule_create?.execute?.(
					{
						title: "20m Follow-up",
						prompt: "Check overdue tasks.",
						accessMode: "read_only",
						schedule: { kind: "once", delayMinutes: 20 },
					},
					{ toolCallId: "tc-1", messages: [], context: undefined },
				)) as {
					ok: boolean;
					job: ScheduledJob;
					humanSchedule: string;
				};
				expect(createDelay.ok).toBe(true);
				expect(createDelay.job.schedule).toEqual({
					kind: "once",
					runAtIso: "2026-12-29T11:54:00.000Z",
				});
				expect(createDelay.humanSchedule).toContain("14:54");
				expect(createDelay.humanSchedule).toContain("(Europe/Istanbul)");
				expect(createDelay.humanSchedule).not.toContain("17:54");

				const rowDelay = await env.DB.prepare(
					"SELECT schedule_spec_json, next_run_at, timezone FROM scheduled_jobs WHERE id = ? AND workspace_id = ?",
				)
					.bind(createDelay.job.id, ws.workspaceId)
					.first<{ schedule_spec_json: string; next_run_at: string; timezone: string }>();
				expect(JSON.parse(rowDelay?.schedule_spec_json ?? "{}")).toEqual({
					kind: "once",
					runAtIso: "2026-12-29T11:54:00.000Z",
				});
				expect(rowDelay?.next_run_at).toBe("2026-12-29T11:54:00.000Z");
				expect(rowDelay?.timezone).toBe("Europe/Istanbul");

				// Update using localDateTime (relying on existing job timezone Europe/Istanbul)
				const updateLocal = (await tools.schedule_manage?.execute?.(
					{
						action: "update",
						jobId: createDelay.job.id,
						patch: {
							schedule: { kind: "once", localDateTime: "2026-12-30T14:54" },
						},
					},
					{ toolCallId: "tc-2", messages: [], context: undefined },
				)) as {
					ok: boolean;
					job: ScheduledJob;
					humanSchedule: string;
				};
				expect(updateLocal.ok).toBe(true);
				expect(updateLocal.job.schedule).toEqual({
					kind: "once",
					runAtIso: "2026-12-30T11:54:00.000Z",
				});
				expect(updateLocal.humanSchedule).toContain("14:54");
				expect(updateLocal.humanSchedule).toContain("(Europe/Istanbul)");
				expect(updateLocal.humanSchedule).not.toContain("17:54");

				const rowUpdated = await env.DB.prepare(
					"SELECT schedule_spec_json, next_run_at FROM scheduled_jobs WHERE id = ? AND workspace_id = ?",
				)
					.bind(createDelay.job.id, ws.workspaceId)
					.first<{ schedule_spec_json: string; next_run_at: string }>();
				expect(JSON.parse(rowUpdated?.schedule_spec_json ?? "{}")).toEqual({
					kind: "once",
					runAtIso: "2026-12-30T11:54:00.000Z",
				});
				expect(rowUpdated?.next_run_at).toBe("2026-12-30T11:54:00.000Z");

				// Invalid calendar date returns INVALID_SCHEDULE cleanly
				const badDate = (await tools.schedule_create?.execute?.(
					{
						title: "Invalid Feb 30",
						prompt: "Ping.",
						accessMode: "read_only",
						schedule: { kind: "once", localDateTime: "2026-02-30T14:30" },
					},
					{ toolCallId: "tc-3", messages: [], context: undefined },
				)) as { ok: boolean; error: string };
				expect(badDate.ok).toBe(false);
				expect(badDate.error).toBe("INVALID_SCHEDULE");

				// Update on missing job returns not_found
				const missingUpdate = (await tools.schedule_manage?.execute?.(
					{
						action: "update",
						jobId: "nonexistent-job-id",
						patch: {
							schedule: { kind: "once", localDateTime: "2026-12-30T14:54" },
						},
					},
					{ toolCallId: "tc-4", messages: [], context: undefined },
				)) as { ok: boolean; error: string };
				expect(missingUpdate.ok).toBe(false);
				expect(missingUpdate.error).toBe("not_found");
			} finally {
				vi.useRealTimers();
			}
		});
	});
});
