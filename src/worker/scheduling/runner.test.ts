import { tool } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { AppEnv } from "../env";

const mockGetEnabledPluginTools = vi.hoisted(() => vi.fn());

vi.mock("../../plugins/registry", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../../plugins/registry")>();
	mockGetEnabledPluginTools.mockImplementation(actual.getEnabledPluginTools);
	return {
		...actual,
		getEnabledPluginTools: mockGetEnabledPluginTools,
	};
});

vi.mock("agents", () => ({
	getAgentByName: vi.fn(),
}));

vi.mock("../llm/router", () => ({
	createRoutedChatModel: vi.fn(() => {
		throw new Error("createRoutedChatModel should not be called when modelOverride is provided");
	}),
}));

import {
	buildScopedAutomationTools,
	computeRunIdempotencyKey,
	executeScheduledJob,
} from "./runner";

interface MockScheduledJobRow {
	id: string;
	workspace_id: string;
	title: string;
	prompt: string;
	access_mode: "read_only" | "read_write";
	schedule_spec_json: string;
	timezone: string;
	locale: "en" | "tr";
	status: "active" | "paused" | "completed" | "auto_paused";
	next_run_at: string | null;
	last_run_at: string | null;
	run_count: number;
	consecutive_failures: number;
	last_error_code: string | null;
	created_at: string;
	updated_at: string;
}

interface MockJobRunRow {
	id: string;
	workspace_id: string;
	job_id: string;
	trigger_type: string;
	scheduled_for: string | null;
	status: string;
	summary_markdown: string;
	actions_json: string;
	skip_reason: string | null;
	error_code: string | null;
	error_message: string | null;
	started_at: string;
	finished_at: string | null;
}

interface MockInboxItemRow {
	id: string;
	workspace_id: string;
	job_id: string | null;
	run_id: string | null;
	kind: string;
	severity: string;
	title: string;
	body_markdown: string;
	meta_code: string | null;
	meta_params_json: string;
	actions_json: string;
	status: string;
	created_at: string;
	read_at: string | null;
}

function createInMemoryD1(seedJob: MockScheduledJobRow) {
	const jobs = new Map<string, MockScheduledJobRow>([[seedJob.id, { ...seedJob }]]);
	const runs: MockJobRunRow[] = [];
	const inbox: MockInboxItemRow[] = [];
	const idempotencyKeys = new Set<string>();
	const usage = new Map<
		string,
		{ chat_turns: number; kb_uploads: number; scheduled_runs: number }
	>();

	function makeStatement(sql: string, params: unknown[] = []) {
		const norm = sql.replace(/\s+/g, " ").trim();

		const executeFirst = async <T>(): Promise<T | null> => {
			if (
				norm.includes("FROM scheduled_jobs") &&
				norm.includes("WHERE workspace_id = ? AND id = ?")
			) {
				const [wsId, jobId] = params as [string, string];
				const row = jobs.get(jobId);
				return row && row.workspace_id === wsId ? ({ ...row } as T) : null;
			}
			if (
				norm.startsWith("INSERT INTO workspace_usage") &&
				norm.includes("scheduled_runs = scheduled_runs + 1")
			) {
				const [wsId, day, limit] = params as [string, string, number];
				const key = `${wsId}:${day}`;
				const cur = usage.get(key) ?? { chat_turns: 0, kb_uploads: 0, scheduled_runs: 0 };
				if (cur.scheduled_runs >= limit) {
					return null;
				}
				cur.scheduled_runs += 1;
				usage.set(key, cur);
				return { ...cur } as T;
			}
			if (norm.startsWith("SELECT chat_turns, kb_uploads, scheduled_runs FROM workspace_usage")) {
				const [wsId, day] = params as [string, string];
				const cur = usage.get(`${wsId}:${day}`);
				return cur ? ({ ...cur } as T) : null;
			}
			if (
				norm.startsWith("UPDATE scheduled_jobs SET consecutive_failures = consecutive_failures + 1")
			) {
				const [errorCode, updatedAt, wsId, jobId] = params as [string, string, string, string];
				const row = jobs.get(jobId);
				if (!row || row.workspace_id !== wsId) return null;
				row.consecutive_failures += 1;
				row.last_error_code = errorCode;
				row.updated_at = updatedAt;
				return { consecutive_failures: row.consecutive_failures } as T;
			}
			return null;
		};

		const executeAll = async <T>(): Promise<{ results: T[] }> => {
			if (norm.includes("FROM workspace_plugins WHERE workspace_id = ?")) {
				return {
					results: [
						{ id: "workspace-hub", enabled: 1, updated_at: seedJob.updated_at },
						{ id: "knowledge-hub", enabled: 1, updated_at: seedJob.updated_at },
						{ id: "web-research", enabled: 1, updated_at: seedJob.updated_at },
					] as T[],
				};
			}
			return { results: [] };
		};

		const executeRun = async () => {
			if (norm.startsWith("INSERT OR IGNORE INTO job_idempotency_keys")) {
				const [key] = params as [string];
				if (idempotencyKeys.has(key)) {
					return { success: true, meta: { changes: 0 } };
				}
				idempotencyKeys.add(key);
				return { success: true, meta: { changes: 1 } };
			}
			if (norm.startsWith("INSERT INTO job_runs")) {
				if (norm.includes("'failed'")) {
					if (norm.includes("''")) {
						if (params.length === 9) {
							// Quota exceeded insert (no actions param)
							const [
								id,
								wsId,
								jobId,
								triggerType,
								scheduledFor,
								errorCode,
								errorMessage,
								startedAt,
								finishedAt,
							] = params as [
								string,
								string,
								string,
								string,
								string | null,
								string,
								string,
								string,
								string,
							];
							runs.push({
								id,
								workspace_id: wsId,
								job_id: jobId,
								trigger_type: triggerType,
								scheduled_for: scheduledFor,
								status: "failed",
								summary_markdown: "",
								actions_json: "[]",
								skip_reason: null,
								error_code: errorCode,
								error_message: errorMessage,
								started_at: startedAt,
								finished_at: finishedAt,
							});
						} else {
							const [
								id,
								wsId,
								jobId,
								triggerType,
								scheduledFor,
								actionsJson,
								errorCode,
								errorMessage,
								startedAt,
								finishedAt,
							] = params as [
								string,
								string,
								string,
								string,
								string | null,
								string,
								string,
								string,
								string,
								string,
							];
							runs.push({
								id,
								workspace_id: wsId,
								job_id: jobId,
								trigger_type: triggerType,
								scheduled_for: scheduledFor,
								status: "failed",
								summary_markdown: "",
								actions_json: actionsJson,
								skip_reason: null,
								error_code: errorCode,
								error_message: errorMessage,
								started_at: startedAt,
								finished_at: finishedAt,
							});
						}
					}
				} else {
					const [
						id,
						wsId,
						jobId,
						triggerType,
						scheduledFor,
						status,
						summaryMarkdown,
						actionsJson,
						skipReason,
						startedAt,
						finishedAt,
					] = params as [
						string,
						string,
						string,
						string,
						string | null,
						string,
						string,
						string,
						string | null,
						string,
						string,
					];
					runs.push({
						id,
						workspace_id: wsId,
						job_id: jobId,
						trigger_type: triggerType,
						scheduled_for: scheduledFor,
						status,
						summary_markdown: summaryMarkdown,
						actions_json: actionsJson,
						skip_reason: skipReason,
						error_code: null,
						error_message: null,
						started_at: startedAt,
						finished_at: finishedAt,
					});
				}
				return { success: true, meta: { changes: 1 } };
			}
			if (norm.startsWith("UPDATE scheduled_jobs SET last_run_at = ?")) {
				const [lastRunAt, updatedAt, wsId, jobId] = params as [string, string, string, string];
				const row = jobs.get(jobId);
				if (row && row.workspace_id === wsId) {
					row.last_run_at = lastRunAt;
					row.run_count += 1;
					row.consecutive_failures = 0;
					row.last_error_code = null;
					row.updated_at = updatedAt;
					return { success: true, meta: { changes: 1 } };
				}
				return { success: true, meta: { changes: 0 } };
			}
			if (norm.startsWith("UPDATE scheduled_jobs SET status = 'auto_paused'")) {
				const [updatedAt, wsId, jobId] = params as [string, string, string];
				const row = jobs.get(jobId);
				if (row && row.workspace_id === wsId) {
					row.status = "auto_paused";
					row.next_run_at = null;
					row.updated_at = updatedAt;
					return { success: true, meta: { changes: 1 } };
				}
				return { success: true, meta: { changes: 0 } };
			}
			if (norm.startsWith("INSERT INTO inbox_items")) {
				const [
					id,
					wsId,
					jobId,
					runId,
					kind,
					severity,
					title,
					bodyMarkdown,
					metaCode,
					metaParamsJson,
					actionsJson,
					status,
					createdAt,
					readAt,
				] = params as [
					string,
					string,
					string | null,
					string | null,
					string,
					string,
					string,
					string,
					string | null,
					string,
					string,
					string,
					string,
					string | null,
				];
				inbox.push({
					id,
					workspace_id: wsId,
					job_id: jobId,
					run_id: runId,
					kind,
					severity,
					title,
					body_markdown: bodyMarkdown,
					meta_code: metaCode,
					meta_params_json: metaParamsJson,
					actions_json: actionsJson,
					status,
					created_at: createdAt,
					read_at: readAt,
				});
				return { success: true, meta: { changes: 1 } };
			}
			return { success: true, meta: { changes: 0 } };
		};

		return {
			bind: (...nextParams: unknown[]) => makeStatement(sql, nextParams),
			first: executeFirst,
			all: executeAll,
			run: executeRun,
		};
	}

	const db = {
		prepare: (sql: string) => makeStatement(sql),
		batch: async (stmts: Array<{ run: () => Promise<unknown> }>) => {
			const out = [];
			for (const s of stmts) {
				out.push(await s.run());
			}
			return out;
		},
	} as unknown as D1Database;

	return { db, jobs, runs, inbox, idempotencyKeys, usage };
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

function createSampleJob(overrides: Partial<MockScheduledJobRow> = {}): MockScheduledJobRow {
	const nowIso = "2026-12-20T09:00:00.000Z";
	return {
		id: "sched-test-1",
		workspace_id: "ws-test",
		title: "Morning Briefing",
		prompt: "Check overdue P0 tasks and summarize.",
		access_mode: "read_only",
		schedule_spec_json: JSON.stringify({ kind: "daily", localTime: "09:00" }),
		timezone: "UTC",
		locale: "en",
		status: "active",
		next_run_at: "2026-12-21T09:00:00.000Z",
		last_run_at: null,
		run_count: 0,
		consecutive_failures: 0,
		last_error_code: null,
		created_at: nowIso,
		updated_at: nowIso,
		...overrides,
	};
}

function makeFakeEnv(db: D1Database): AppEnv {
	return {
		DB: db,
		AI: {} as Ai,
		KB_BUCKET: {} as R2Bucket,
		KB_DOCS_INDEX: {} as VectorizeIndex,
		KB_MEMORIES_INDEX: {} as VectorizeIndex,
		ASSETS: {} as Fetcher,
		ExecutiveChatAgent: {} as AppEnv["ExecutiveChatAgent"],
		KB_INGEST_WORKFLOW: {} as AppEnv["KB_INGEST_WORKFLOW"],
	};
}

describe("scheduled automation runner", () => {
	it("scopes read_only to read tools + automation_skip_notification only", () => {
		const fakePluginTools = {
			workspace_search: tool({
				description: "search",
				inputSchema: z.object({}),
				execute: async () => ({}),
			}),
			workspace_get_member_workload: tool({
				description: "workload",
				inputSchema: z.object({}),
				execute: async () => ({}),
			}),
			kb_search: tool({
				description: "kb",
				inputSchema: z.object({}),
				execute: async () => ({}),
			}),
			web_search: tool({
				description: "web",
				inputSchema: z.object({}),
				execute: async () => ({}),
			}),
			workspace_upsert_task: tool({
				description: "upsert",
				inputSchema: z.object({}),
				execute: async () => ({}),
			}),
			workspace_bulk_remove_members: tool({
				description: "remove",
				inputSchema: z.object({}),
				execute: async () => ({}),
			}),
			kb_delete_item: tool({
				description: "delete",
				inputSchema: z.object({}),
				execute: async () => ({}),
			}),
		};

		const scoped = buildScopedAutomationTools(fakePluginTools, "read_only", "scheduled", {
			onActionReceipts: () => {},
			onSkip: () => {},
		});

		expect(Object.keys(scoped).sort()).toEqual([
			"automation_skip_notification",
			"kb_search",
			"web_search",
			"workspace_get_member_workload",
			"workspace_search",
		]);
	});

	it("excludes Tier-3 destructive tools and rejects workspace_manage_member(action='remove') in read_write", async () => {
		const manageExecute = vi.fn(async () => ({
			user: { id: "u-1", name: "Ada" },
			auditId: "aud-1",
			action: "create",
			undoScope: "workspace",
		}));
		const receipts: unknown[] = [];

		const fakePluginTools = {
			workspace_search: tool({
				description: "search",
				inputSchema: z.object({}),
				execute: async () => ({}),
			}),
			workspace_manage_member: tool({
				description: "manage",
				inputSchema: z.object({
					action: z.enum(["create", "update", "remove"]),
					userId: z.string().optional(),
				}),
				execute: manageExecute,
			}),
			workspace_bulk_remove_members: tool({
				description: "bulk remove",
				inputSchema: z.object({}),
				execute: async () => ({}),
			}),
			kb_delete_item: tool({
				description: "kb delete",
				inputSchema: z.object({}),
				execute: async () => ({}),
			}),
			kb_ingest_attachment: tool({
				description: "ingest",
				inputSchema: z.object({}),
				execute: async () => ({}),
			}),
			workspace_delete_preview: tool({
				description: "preview",
				inputSchema: z.object({}),
				execute: async () => ({}),
			}),
			kb_save_memory: tool({
				description: "save mem",
				inputSchema: z.object({}),
				execute: async () => ({
					outcome: "ADD",
					memory: { id: "m-1", kind: "fact" },
					auditId: "aud-m-1",
					undoScope: "kb",
				}),
			}),
		};

		const scoped = buildScopedAutomationTools(fakePluginTools, "read_write", "scheduled", {
			onActionReceipts: (r) => receipts.push(...r),
			onSkip: () => {},
		});

		expect(scoped.workspace_bulk_remove_members).toBeUndefined();
		expect(scoped.kb_delete_item).toBeUndefined();
		expect(scoped.kb_ingest_attachment).toBeUndefined();
		expect(scoped.workspace_delete_preview).toBeUndefined();
		expect(scoped.workspace_manage_member).toBeDefined();
		expect(scoped.kb_save_memory).toBeDefined();

		const memberTool = scoped.workspace_manage_member as {
			execute: (input: unknown, opts: unknown) => Promise<unknown>;
		};
		const blocked = await memberTool.execute({ action: "remove", userId: "u-1" }, {});
		expect(blocked).toEqual({ error: "TIER3_BLOCKED_IN_AUTOMATION" });
		expect(await memberTool.execute({ action: "archive", userId: "u-1" }, {})).toEqual({
			error: "TIER3_BLOCKED_IN_AUTOMATION",
		});
		expect(await memberTool.execute({}, {})).toEqual({
			error: "TIER3_BLOCKED_IN_AUTOMATION",
		});
		expect(manageExecute).not.toHaveBeenCalled();

		await memberTool.execute({ action: "create" }, {});
		expect(manageExecute).toHaveBeenCalledTimes(1);
		expect(receipts).toHaveLength(1);
		expect(receipts[0]).toMatchObject({
			toolName: "workspace_manage_member",
			summaryCode: "action_member_created",
			auditId: "aud-1",
			auditScope: "workspace",
		});
	});

	it("marks run as skipped and creates zero inbox items when automation_skip_notification is called", async () => {
		const { db, runs, inbox, jobs } = createInMemoryD1(createSampleJob());
		let step = 0;
		const model = new MockLanguageModelV4({
			doGenerate: async () => {
				step += 1;
				if (step === 1) {
					return makeToolCallResult("tc-skip-1", "automation_skip_notification", {
						reason: "No overdue P0 tasks found.",
					});
				}
				return makeTextResult("Skipped briefing.");
			},
		});

		const result = await executeScheduledJob(makeFakeEnv(db), {
			workspaceId: "ws-test",
			jobId: "sched-test-1",
			triggerType: "manual",
			now: new Date("2026-12-20T09:00:00.000Z"),
			modelOverride: model,
		});

		expect(result.status).toBe("skipped");
		expect(result.skipped).toBe(true);
		expect(result.skipReason).toBe("No overdue P0 tasks found.");
		expect(result.inboxItemId).toBeUndefined();
		expect(runs).toHaveLength(1);
		expect(runs[0]?.status).toBe("skipped");
		expect(runs[0]?.skip_reason).toBe("No overdue P0 tasks found.");
		expect(inbox).toHaveLength(0);
		expect(jobs.get("sched-test-1")?.run_count).toBe(1);
	});

	it("performs zero DB writes on dry_run and forces read_only tools", async () => {
		const { db, runs, inbox, jobs, usage } = createInMemoryD1(
			createSampleJob({ access_mode: "read_write" }),
		);
		let seenToolNames: string[] = [];
		const model = new MockLanguageModelV4({
			doGenerate: async (options) => {
				seenToolNames = (options.tools ?? []).map((t) => t.name).sort();
				return makeTextResult("Dry-run preview complete.");
			},
		});

		const result = await executeScheduledJob(makeFakeEnv(db), {
			workspaceId: "ws-test",
			jobId: "sched-test-1",
			triggerType: "dry_run",
			now: new Date("2026-12-20T09:00:00.000Z"),
			modelOverride: model,
		});

		expect(result.status).toBe("completed");
		expect(result.triggerType).toBe("dry_run");
		expect(result.summaryMarkdown).toBe("Dry-run preview complete.");
		expect(seenToolNames).toEqual([
			"automation_skip_notification",
			"kb_search",
			"web_search",
			"workspace_get_member_workload",
			"workspace_search",
		]);
		expect(runs).toHaveLength(0);
		expect(inbox).toHaveLength(0);
		expect(usage.size).toBe(0);
		expect(jobs.get("sched-test-1")?.run_count).toBe(0);
	});

	it("deduplicates duplicate scheduled triggers using SHA-256 idempotency keys", async () => {
		const { db, runs, inbox } = createInMemoryD1(createSampleJob());
		const scheduledForIso = "2026-12-20T09:00:00.000Z";
		const key1 = await computeRunIdempotencyKey("ws-test", "sched-test-1", scheduledForIso);
		const key2 = await computeRunIdempotencyKey("ws-test", "sched-test-1", scheduledForIso);
		expect(key1).toBe(key2);
		expect(key1).toMatch(/^[0-9a-f]{64}$/);

		const model = new MockLanguageModelV4({
			doGenerate: async () => makeTextResult("Morning briefing ready."),
		});

		const first = await executeScheduledJob(makeFakeEnv(db), {
			workspaceId: "ws-test",
			jobId: "sched-test-1",
			triggerType: "scheduled",
			scheduledForIso,
			now: new Date(scheduledForIso),
			modelOverride: model,
		});
		const second = await executeScheduledJob(makeFakeEnv(db), {
			workspaceId: "ws-test",
			jobId: "sched-test-1",
			triggerType: "scheduled",
			scheduledForIso,
			now: new Date(scheduledForIso),
			modelOverride: model,
		});

		expect(first.status).toBe("completed");
		expect(second.status).toBe("deduplicated");
		expect(runs).toHaveLength(1);
		expect(inbox).toHaveLength(1);
		expect(inbox[0]?.kind).toBe("briefing");
	});

	it("auto-pauses job and emits urgent alert inbox item after 3 consecutive errors", async () => {
		const { db, runs, inbox, jobs } = createInMemoryD1(createSampleJob());
		const failingModel = new MockLanguageModelV4({
			doGenerate: async () => {
				throw new Error("Upstream LLM timeout");
			},
		});

		const r1 = await executeScheduledJob(makeFakeEnv(db), {
			workspaceId: "ws-test",
			jobId: "sched-test-1",
			triggerType: "manual",
			now: new Date("2026-12-20T09:00:00.000Z"),
			modelOverride: failingModel,
		});
		const r2 = await executeScheduledJob(makeFakeEnv(db), {
			workspaceId: "ws-test",
			jobId: "sched-test-1",
			triggerType: "manual",
			now: new Date("2026-12-20T09:05:00.000Z"),
			modelOverride: failingModel,
		});
		const r3 = await executeScheduledJob(makeFakeEnv(db), {
			workspaceId: "ws-test",
			jobId: "sched-test-1",
			triggerType: "manual",
			now: new Date("2026-12-20T09:10:00.000Z"),
			modelOverride: failingModel,
		});

		expect(r1.status).toBe("failed");
		expect(r1.autoPaused).toBe(false);
		expect(r2.status).toBe("failed");
		expect(r2.autoPaused).toBe(false);
		expect(r3.status).toBe("failed");
		expect(r3.autoPaused).toBe(true);
		expect(runs).toHaveLength(3);
		expect(jobs.get("sched-test-1")?.status).toBe("auto_paused");
		expect(jobs.get("sched-test-1")?.next_run_at).toBeNull();
		expect(jobs.get("sched-test-1")?.consecutive_failures).toBe(3);
		expect(inbox).toHaveLength(1);
		expect(inbox[0]?.kind).toBe("alert");
		expect(inbox[0]?.severity).toBe("danger");
		expect(inbox[0]?.meta_code).toBe("inbox_alert_auto_paused");
	});

	it("emits warn alert with executed action receipts on partial failure and includes actions on auto_paused danger alert", async () => {
		const { db, runs, inbox, jobs } = createInMemoryD1(
			createSampleJob({ access_mode: "read_write" }),
		);

		let writeCounter = 0;
		const makeFakeTools = () => ({
			workspace_upsert_task: tool({
				description: "Upsert task",
				inputSchema: z.object({ title: z.string() }),
				execute: async ({ title }) => {
					writeCounter += 1;
					return {
						operation: "created",
						auditId: `aud-partial-${writeCounter}`,
						task: {
							id: `t-partial-${writeCounter}`,
							key: `TSK-20${writeCounter}`,
							title,
						},
					};
				},
			}),
		});

		const makeWriteThenThrowModel = () => {
			let step = 0;
			return new MockLanguageModelV4({
				doGenerate: async () => {
					step += 1;
					if (step === 1) {
						return makeToolCallResult(`tc-write-${writeCounter + 1}`, "workspace_upsert_task", {
							title: `Partial Task ${writeCounter + 1}`,
						});
					}
					throw new Error("LLM crashed after write");
				},
			});
		};

		const makeImmediateThrowModel = () =>
			new MockLanguageModelV4({
				doGenerate: async () => {
					throw new Error("Upstream LLM timeout");
				},
			});

		// Failure #1: reversible write succeeds, then model throws -> warn alert with receipt for [Undo]
		mockGetEnabledPluginTools.mockResolvedValueOnce({
			tools: makeFakeTools(),
			enabledPluginIds: ["workspace-hub"],
			readyPluginIds: ["workspace-hub"],
		});
		const r1 = await executeScheduledJob(makeFakeEnv(db), {
			workspaceId: "ws-test",
			jobId: "sched-test-1",
			triggerType: "manual",
			now: new Date("2026-12-20T09:00:00.000Z"),
			modelOverride: makeWriteThenThrowModel(),
		});

		expect(r1.status).toBe("failed");
		expect(r1.autoPaused).toBe(false);
		expect(r1.inboxItemId).toBeDefined();
		expect(runs).toHaveLength(1);
		expect(runs[0]?.status).toBe("failed");
		expect(JSON.parse(runs[0]?.actions_json ?? "[]")).toHaveLength(1);
		expect(inbox).toHaveLength(1);
		expect(inbox[0]?.kind).toBe("alert");
		expect(inbox[0]?.severity).toBe("warn");
		expect(inbox[0]?.meta_code).toBe("inbox_alert_partial_failure");
		expect(JSON.parse(inbox[0]?.meta_params_json ?? "{}")).toMatchObject({
			failures: 1,
			actionCount: 1,
			errorCode: "SCHEDULED_RUN_ERROR",
		});
		const warnActions = JSON.parse(inbox[0]?.actions_json ?? "[]") as Array<{
			auditId?: string;
			auditScope?: string;
			entityKey?: string;
		}>;
		expect(warnActions).toHaveLength(1);
		expect(warnActions[0]).toMatchObject({
			auditId: "aud-partial-1",
			auditScope: "workspace",
			entityKey: "TSK-201",
		});

		// Failure #2: no writes, fails silently without extra alert
		mockGetEnabledPluginTools.mockResolvedValueOnce({
			tools: makeFakeTools(),
			enabledPluginIds: ["workspace-hub"],
			readyPluginIds: ["workspace-hub"],
		});
		const r2 = await executeScheduledJob(makeFakeEnv(db), {
			workspaceId: "ws-test",
			jobId: "sched-test-1",
			triggerType: "manual",
			now: new Date("2026-12-20T09:05:00.000Z"),
			modelOverride: makeImmediateThrowModel(),
		});
		expect(r2.status).toBe("failed");
		expect(r2.autoPaused).toBe(false);
		expect(r2.inboxItemId).toBeUndefined();
		expect(inbox).toHaveLength(1);

		// Failure #3: reversible write succeeds, then model throws -> auto_paused danger alert includes actions
		mockGetEnabledPluginTools.mockResolvedValueOnce({
			tools: makeFakeTools(),
			enabledPluginIds: ["workspace-hub"],
			readyPluginIds: ["workspace-hub"],
		});
		const r3 = await executeScheduledJob(makeFakeEnv(db), {
			workspaceId: "ws-test",
			jobId: "sched-test-1",
			triggerType: "manual",
			now: new Date("2026-12-20T09:10:00.000Z"),
			modelOverride: makeWriteThenThrowModel(),
		});

		expect(r3.status).toBe("failed");
		expect(r3.autoPaused).toBe(true);
		expect(jobs.get("sched-test-1")?.status).toBe("auto_paused");
		expect(inbox).toHaveLength(2);
		expect(inbox[1]?.kind).toBe("alert");
		expect(inbox[1]?.severity).toBe("danger");
		expect(inbox[1]?.meta_code).toBe("inbox_alert_auto_paused");
		const dangerActions = JSON.parse(inbox[1]?.actions_json ?? "[]") as Array<{
			auditId?: string;
			auditScope?: string;
			entityKey?: string;
		}>;
		expect(dangerActions).toHaveLength(1);
		expect(dangerActions[0]).toMatchObject({
			auditId: "aud-partial-2",
			auditScope: "workspace",
			entityKey: "TSK-202",
		});
	});
});
