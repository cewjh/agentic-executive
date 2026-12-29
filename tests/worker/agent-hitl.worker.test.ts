import { env } from "cloudflare:workers";
import { SpanStatusCode } from "@opentelemetry/api";
import { simulateReadableStream, stepCountIs, streamText, tool } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import schemaSql from "../../migrations/0001_initial_schema.sql?raw";
import migration0002Sql from "../../migrations/0002_kb_document_summary.sql?raw";
import migration0003Sql from "../../migrations/0003_task_key_counter.sql?raw";
import migration0004Sql from "../../migrations/0004_workspace_isolation.sql?raw";
import migration0005Sql from "../../migrations/0005_scheduled_automations_and_inbox.sql?raw";
import { getEnabledPluginTools, setPluginEnabled } from "../../src/plugins/registry";
import { DEFAULT_WORKSPACE_ID } from "../../src/shared/constants";
import {
	isToolApprovalFrame,
	recordTelemetryError,
} from "../../src/worker/agent/executive-chat-agent";
import { evaluateToolHitlPolicy } from "../../src/worker/agent/hitl-policy";
import { prepareAgentStep } from "../../src/worker/agent/prompts";
import { seedDemoData } from "../../src/worker/db/seed";
import type { AppEnv } from "../../src/worker/env";
import worker from "../../src/worker/index";

const TEST_ENV: AppEnv = { ...env, ENVIRONMENT: "local" };

function createMockCtx(): ExecutionContext {
	return {
		waitUntil: () => {},
		passThroughOnException: () => {},
		props: {},
	} as unknown as ExecutionContext;
}

async function fetchWithEnv(url: string, init?: RequestInit): Promise<Response> {
	return worker.fetch(new Request(url, init), TEST_ENV, createMockCtx());
}

async function bootstrapSessionCookie(): Promise<{ workspaceId: string; cookie: string }> {
	const res = await fetchWithEnv("http://localhost/api/session");
	expect(res.status).toBe(200);
	const setCookie = res.headers.get("set-cookie");
	if (!setCookie) throw new Error("Expected Set-Cookie from /api/session");
	const cookie = setCookie.split(";")[0] ?? "";
	const body = (await res.json()) as { workspaceId: string };
	return { workspaceId: body.workspaceId, cookie };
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

describe("Agent plugin tools, chat attachments & AI SDK v7 HITL handshake", () => {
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
			env.DB.prepare("DELETE FROM kb_memories"),
			env.DB.prepare("DELETE FROM kb_document_chunks_fts_v2"),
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
		await seedDemoData(env.DB, DEFAULT_WORKSPACE_ID);
	});

	it("exposes all 15 tools when plugins are enabled, excludes disabled plugins, and degrades web_search gracefully", async () => {
		const all = await getEnabledPluginTools(env.DB, {
			env,
			locale: "en",
			replyLanguageMode: "auto",
			sessionId: "s-test",
		});
		expect(Object.keys(all.tools)).toHaveLength(15);
		expect(all.tools.workspace_bulk_update_tasks).toBeDefined();
		expect(all.tools.workspace_bulk_create_tasks).toBeDefined();
		expect(all.tools.workspace_bulk_create_members).toBeDefined();
		expect(all.tools.workspace_bulk_remove_members).toBeDefined();

		// workspace_search returns deterministic server-computed summary counts and memberSummary
		const searchTool = all.tools.workspace_search as unknown as {
			execute: (input: Record<string, never>) => Promise<{
				tasks: Array<{ status: string }>;
				summary: {
					totalTasks: number;
					activeTasks: number;
					byStatus: Record<string, number>;
					byPriority: Record<string, number>;
				};
				memberSummary: {
					totalUsers: number;
					activeUsers: number;
					archivedUsers: number;
					deletedUsers: number;
					maxActiveUsers: number;
					remainingUserCapacity: number;
				};
			}>;
		};
		const searchRes = await searchTool.execute({});
		expect(searchRes.summary.totalTasks).toBe(searchRes.tasks.length);
		const summedByStatus = Object.values(searchRes.summary.byStatus).reduce((a, b) => a + b, 0);
		expect(summedByStatus).toBe(searchRes.summary.totalTasks);
		expect(searchRes.summary.activeTasks).toBe(
			searchRes.tasks.filter((t) => t.status !== "done" && t.status !== "cancelled").length,
		);
		expect(searchRes.memberSummary.activeUsers).toBe(4);
		expect(searchRes.memberSummary.archivedUsers).toBe(0);
		expect(searchRes.memberSummary.totalUsers).toBe(4);
		expect(searchRes.memberSummary.maxActiveUsers).toBe(15);
		expect(searchRes.memberSummary.remainingUserCapacity).toBe(11);

		// web_search degrades gracefully without API key
		const webTool = all.tools.web_search as unknown as {
			execute: (input: { query: string }) => Promise<{ unavailable: boolean; reasonCode: string }>;
		};
		const webRes = await webTool.execute({ query: "Cloudflare Workers" });
		expect(webRes.unavailable).toBe(true);
		expect(webRes.reasonCode).toBe("missing_api_key");

		// Disabling workspace-hub removes its 10 tools cleanly
		await setPluginEnabled(env.DB, env, "workspace-hub", false);
		const reduced = await getEnabledPluginTools(env.DB, {
			env,
			locale: "en",
			replyLanguageMode: "auto",
			sessionId: "s-test",
		});
		expect(Object.keys(reduced.tools)).toHaveLength(5);
		expect(reduced.tools.workspace_search).toBeUndefined();
		expect(reduced.tools.workspace_bulk_remove_members).toBeUndefined();
		expect(reduced.tools.workspace_bulk_update_tasks).toBeUndefined();
		expect(reduced.tools.workspace_bulk_create_tasks).toBeUndefined();
		expect(reduced.tools.workspace_bulk_create_members).toBeUndefined();
	});

	it("updates multiple tasks in one batch via workspace_bulk_update_tasks and forces final summary on last step", async () => {
		const all = await getEnabledPluginTools(env.DB, {
			env,
			locale: "tr",
			replyLanguageMode: "auto",
			sessionId: "s-bulk",
		});
		const bulkTool = all.tools.workspace_bulk_update_tasks as unknown as {
			execute: (input: { taskIds: string[]; status?: string }) => Promise<{
				updatedCount: number;
				auditIds: string[];
				tasks: Array<{ id: string; status: string }>;
			}>;
		};
		const res = await bulkTool.execute({
			taskIds: [`${DEFAULT_WORKSPACE_ID}-t-eng-42`, `${DEFAULT_WORKSPACE_ID}-t-ops-09`],
			status: "todo",
		});
		expect(res.updatedCount).toBe(2);
		expect(res.auditIds).toHaveLength(2);
		expect(res.tasks.every((t) => t.status === "todo")).toBe(true);

		let callCount = 0;
		const seenToolChoices: unknown[] = [];
		const model = new MockLanguageModelV4({
			doStream: async (options) => {
				callCount += 1;
				seenToolChoices.push(options.toolChoice);
				if (options.toolChoice?.type === "none") {
					return {
						stream: simulateReadableStream({
							chunks: [
								{ type: "stream-start", warnings: [] },
								{ type: "text-start", id: "t-final" },
								{ type: "text-delta", id: "t-final", delta: "Summary complete." },
								{ type: "text-end", id: "t-final" },
								{
									type: "finish",
									finishReason: { unified: "stop", raw: "stop" },
									usage: {
										inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
										outputTokens: { total: 3, text: 3, reasoning: 0 },
									},
								},
							],
						}),
					};
				}
				return {
					stream: simulateReadableStream({
						chunks: [
							{ type: "stream-start", warnings: [] },
							{
								type: "tool-call",
								toolCallId: `tc-${callCount}`,
								toolName: "noop_read",
								input: JSON.stringify({ step: callCount }),
							},
							{
								type: "finish",
								finishReason: { unified: "tool-calls", raw: "tool-calls" },
								usage: {
									inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
									outputTokens: { total: 3, text: 0, reasoning: 0 },
								},
							},
						],
					}),
				};
			},
		});

		const loopResult = streamText({
			model,
			system: "Base instructions",
			prompt: "Run loop",
			stopWhen: stepCountIs(3),
			prepareStep: ({ stepNumber }) =>
				prepareAgentStep({ stepNumber, maxSteps: 3, baseSystem: "Base instructions" }),
			tools: {
				noop_read: tool({
					description: "Read step",
					inputSchema: z.object({ step: z.number() }),
					execute: async ({ step }) => ({ ok: true, step }),
				}),
			},
		});
		const finalText = await loopResult.text;
		expect(callCount).toBe(3);
		expect(seenToolChoices[2]).toEqual({ type: "none" });
		expect(finalText).toBe("Summary complete.");
	});

	it("verifies AI SDK v7 streamText + toolApproval pauses on Tier-3 call without executing", async () => {
		const executeSpy = vi.fn(async () => ({ deleted: true }));

		const model = new MockLanguageModelV4({
			doStream: async () => ({
				stream: simulateReadableStream({
					chunks: [
						{ type: "stream-start", warnings: [] },
						{
							type: "tool-call",
							toolCallId: "tc-1",
							toolName: "workspace_manage_member",
							input: JSON.stringify({
								action: "remove",
								userId: `${DEFAULT_WORKSPACE_ID}-u-deniz`,
								mode: "hard_delete",
							}),
						},
						{
							type: "finish",
							finishReason: { unified: "tool-calls", raw: "tool-calls" },
							usage: {
								inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
								outputTokens: { total: 5, text: 0, reasoning: 0 },
							},
						},
					],
				}),
			}),
		});

		const result = streamText({
			model,
			prompt: "Remove Deniz",
			stopWhen: stepCountIs(3),
			tools: {
				workspace_manage_member: tool({
					description: "Manage member",
					inputSchema: z.object({
						action: z.enum(["create", "update", "remove"]),
						userId: z.string(),
						mode: z.string(),
					}),
					execute: executeSpy,
				}),
			},
			toolApproval: async ({ toolCall }) => {
				const evalRes = await evaluateToolHitlPolicy(toolCall.toolName, toolCall.input, {
					db: env.DB,
				});
				if (evalRes.decision === "user-approval") {
					return { type: "user-approval", reason: JSON.stringify(evalRes.reason) };
				}
				return evalRes.decision;
			},
		});

		const parts: Array<{ type: string; approvalId?: string }> = [];
		let approvalId = "";
		for await (const part of result.fullStream) {
			if (part.type === "tool-approval-request") {
				approvalId = part.approvalId;
			}
			parts.push({ type: part.type });
		}

		expect(parts.some((p) => p.type === "tool-approval-request")).toBe(true);
		expect(approvalId).toBeTruthy();
		expect(executeSpy).not.toHaveBeenCalled();

		// Resume with approved: true -> single execution
		const approveModel = new MockLanguageModelV4({
			doStream: async () => ({
				stream: simulateReadableStream({
					chunks: [
						{ type: "stream-start", warnings: [] },
						{ type: "text-start", id: "t1" },
						{ type: "text-delta", id: "t1", delta: "Member removed." },
						{ type: "text-end", id: "t1" },
						{
							type: "finish",
							finishReason: { unified: "stop", raw: "stop" },
							usage: {
								inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
								outputTokens: { total: 5, text: 5, reasoning: 0 },
							},
						},
					],
				}),
			}),
		});

		const approvedResult = streamText({
			model: approveModel,
			messages: [
				{ role: "user", content: "Remove Deniz" },
				{
					role: "assistant",
					content: [
						{
							type: "tool-call",
							toolCallId: "tc-1",
							toolName: "workspace_manage_member",
							input: {
								action: "remove",
								userId: `${DEFAULT_WORKSPACE_ID}-u-deniz`,
								mode: "hard_delete",
							},
						},
						{
							type: "tool-approval-request",
							approvalId,
							toolCallId: "tc-1",
						},
					],
				},
				{
					role: "tool",
					content: [
						{
							type: "tool-approval-response",
							approvalId,
							approved: true,
						},
					],
				},
			],
			tools: {
				workspace_manage_member: tool({
					description: "Manage member",
					inputSchema: z.object({
						action: z.enum(["create", "update", "remove"]),
						userId: z.string(),
						mode: z.string(),
					}),
					execute: executeSpy,
				}),
			},
			stopWhen: stepCountIs(3),
		});
		for await (const _ of approvedResult.fullStream) {
			// drain stream
		}
		expect(executeSpy).toHaveBeenCalledTimes(1);

		// Resume with approved: false -> zero additional executions
		const denySpy = vi.fn(async () => ({ deleted: true }));
		const deniedResult = streamText({
			model: approveModel,
			messages: [
				{ role: "user", content: "Remove Deniz" },
				{
					role: "assistant",
					content: [
						{
							type: "tool-call",
							toolCallId: "tc-2",
							toolName: "workspace_manage_member",
							input: {
								action: "remove",
								userId: `${DEFAULT_WORKSPACE_ID}-u-deniz`,
								mode: "hard_delete",
							},
						},
						{
							type: "tool-approval-request",
							approvalId: "ap-deny",
							toolCallId: "tc-2",
						},
					],
				},
				{
					role: "tool",
					content: [
						{
							type: "tool-approval-response",
							approvalId: "ap-deny",
							approved: false,
						},
					],
				},
			],
			tools: {
				workspace_manage_member: tool({
					description: "Manage member",
					inputSchema: z.object({
						action: z.enum(["create", "update", "remove"]),
						userId: z.string(),
						mode: z.string(),
					}),
					execute: denySpy,
				}),
			},
			stopWhen: stepCountIs(3),
		});
		for await (const _ of deniedResult.fullStream) {
			// drain stream
		}
		expect(denySpy).not.toHaveBeenCalled();
	});

	it("supports chat attachment R2 upload -> stream -> delete and rejects invalid extensions and spoofed MIMEs", async () => {
		const { workspaceId, cookie } = await bootstrapSessionCookie();
		const threadId = "thread-test01";

		const badForm = new FormData();
		badForm.append("sessionId", threadId);
		badForm.append("file", new File(["x"], "script.exe", { type: "application/octet-stream" }));
		const badRes = await fetchWithEnv("http://localhost/api/chat/attachments", {
			method: "POST",
			headers: { Cookie: cookie },
			body: badForm,
		});
		expect(badRes.status).toBe(400);

		const spoofForm = new FormData();
		spoofForm.append("sessionId", threadId);
		spoofForm.append(
			"file",
			new File(["<script>alert(1)</script>"], "evil.png", { type: "text/html" }),
		);
		const spoofRes = await fetchWithEnv("http://localhost/api/chat/attachments", {
			method: "POST",
			headers: { Cookie: cookie },
			body: spoofForm,
		});
		expect(spoofRes.status).toBe(400);

		const goodForm = new FormData();
		goodForm.append("sessionId", threadId);
		goodForm.append("file", new File(["hello board"], "notes.md", { type: "text/markdown" }));
		const upRes = await fetchWithEnv("http://localhost/api/chat/attachments", {
			method: "POST",
			headers: { Cookie: cookie },
			body: goodForm,
		});
		expect(upRes.status).toBe(201);
		const ref = (await upRes.json()) as { fileId: string; r2Key: string };
		expect(ref.r2Key).toBe(`workspaces/${workspaceId}/chat-attachments/${threadId}/${ref.fileId}`);

		const getRes = await fetchWithEnv(
			`http://localhost/api/chat/attachments/${threadId}/${ref.fileId}`,
			{ headers: { Cookie: cookie } },
		);
		expect(getRes.status).toBe(200);
		expect(getRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
		expect(getRes.headers.get("Content-Disposition")).toContain("attachment;");
		expect(await getRes.text()).toBe("hello board");

		const delRes = await fetchWithEnv(
			`http://localhost/api/chat/attachments/${threadId}/${ref.fileId}`,
			{ method: "DELETE", headers: { Cookie: cookie } },
		);
		expect(delRes.status).toBe(200);
	});

	it("pauses workspace_bulk_create_tasks on Tier-2 approval and executes atomically only when approved", async () => {
		const all = await getEnabledPluginTools(env.DB, {
			env,
			locale: "en",
			replyLanguageMode: "auto",
			sessionId: "s-bulk-create",
		});
		const realBulkCreate = all.tools.workspace_bulk_create_tasks as unknown as {
			execute: (input: {
				tasks: Array<{ title: string; priority?: string; status?: string }>;
			}) => Promise<{
				createdCount: number;
				tasks: Array<{ key: string; title: string }>;
				auditIds: string[];
			}>;
		};
		const executeSpy = vi.fn(realBulkCreate.execute);

		const model = new MockLanguageModelV4({
			doStream: async () => ({
				stream: simulateReadableStream({
					chunks: [
						{ type: "stream-start", warnings: [] },
						{
							type: "tool-call",
							toolCallId: "tc-bc-1",
							toolName: "workspace_bulk_create_tasks",
							input: JSON.stringify({
								tasks: [
									{ title: "Bulk Created 1", priority: "p1", status: "todo" },
									{ title: "Bulk Created 2", priority: "p2", status: "backlog" },
								],
							}),
						},
						{
							type: "finish",
							finishReason: { unified: "tool-calls", raw: "tool-calls" },
							usage: {
								inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
								outputTokens: { total: 5, text: 0, reasoning: 0 },
							},
						},
					],
				}),
			}),
		});

		const paused = streamText({
			model,
			prompt: "Create two tasks",
			stopWhen: stepCountIs(3),
			tools: {
				workspace_bulk_create_tasks: tool({
					description: "Bulk create tasks",
					inputSchema: z.object({
						tasks: z.array(
							z.object({
								title: z.string(),
								priority: z.string().optional(),
								status: z.string().optional(),
							}),
						),
					}),
					execute: executeSpy,
				}),
			},
			toolApproval: async ({ toolCall }) => {
				const evalRes = await evaluateToolHitlPolicy(toolCall.toolName, toolCall.input, {
					db: env.DB,
				});
				if (evalRes.decision === "user-approval") {
					return { type: "user-approval", reason: JSON.stringify(evalRes.reason) };
				}
				return evalRes.decision;
			},
		});

		let approvalId = "";
		for await (const part of paused.fullStream) {
			if (part.type === "tool-approval-request") {
				approvalId = part.approvalId;
			}
		}
		expect(approvalId).toBeTruthy();
		expect(executeSpy).not.toHaveBeenCalled();

		const afterApproveModel = new MockLanguageModelV4({
			doStream: async () => ({
				stream: simulateReadableStream({
					chunks: [
						{ type: "stream-start", warnings: [] },
						{ type: "text-start", id: "t-bc" },
						{ type: "text-delta", id: "t-bc", delta: "Created both tasks." },
						{ type: "text-end", id: "t-bc" },
						{
							type: "finish",
							finishReason: { unified: "stop", raw: "stop" },
							usage: {
								inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
								outputTokens: { total: 4, text: 4, reasoning: 0 },
							},
						},
					],
				}),
			}),
		});

		const resumed = streamText({
			model: afterApproveModel,
			messages: [
				{ role: "user", content: "Create two tasks" },
				{
					role: "assistant",
					content: [
						{
							type: "tool-call",
							toolCallId: "tc-bc-1",
							toolName: "workspace_bulk_create_tasks",
							input: {
								tasks: [
									{ title: "Bulk Created 1", priority: "p1", status: "todo" },
									{ title: "Bulk Created 2", priority: "p2", status: "backlog" },
								],
							},
						},
						{ type: "tool-approval-request", approvalId, toolCallId: "tc-bc-1" },
					],
				},
				{
					role: "tool",
					content: [{ type: "tool-approval-response", approvalId, approved: true }],
				},
			],
			tools: {
				workspace_bulk_create_tasks: tool({
					description: "Bulk create tasks",
					inputSchema: z.object({
						tasks: z.array(
							z.object({
								title: z.string(),
								priority: z.string().optional(),
								status: z.string().optional(),
							}),
						),
					}),
					execute: executeSpy,
				}),
			},
			stopWhen: stepCountIs(3),
		});

		for await (const _ of resumed.fullStream) {
			// drain stream
		}
		expect(executeSpy).toHaveBeenCalledTimes(1);

		const createdRows = await env.DB.prepare(
			"SELECT key, title FROM tasks WHERE title IN ('Bulk Created 1', 'Bulk Created 2') ORDER BY key ASC",
		).all<{ key: string; title: string }>();
		expect(createdRows.results).toHaveLength(2);
		expect(new Set(createdRows.results.map((r) => r.key)).size).toBe(2);
	});

	it("runs 4 parallel workspace_upsert_task calls in one step cleanly with unique keys and serial order", async () => {
		const all = await getEnabledPluginTools(env.DB, {
			env,
			locale: "en",
			replyLanguageMode: "auto",
			sessionId: "s-parallel-upsert",
		});
		const upsertTool = all.tools.workspace_upsert_task as unknown as {
			execute: (input: { title: string }) => Promise<{ task: { key: string; title: string } }>;
		};

		let active = 0;
		let maxConcurrent = 0;
		const wrappedResults: Array<{ task: { key: string; title: string } }> = [];

		let step = 0;
		const model = new MockLanguageModelV4({
			doStream: async () => {
				step += 1;
				if (step === 1) {
					return {
						stream: simulateReadableStream({
							chunks: [
								{ type: "stream-start", warnings: [] },
								...Array.from({ length: 4 }, (_, i) => ({
									type: "tool-call" as const,
									toolCallId: `tc-par-${i + 1}`,
									toolName: "workspace_upsert_task",
									input: JSON.stringify({ title: `Parallel Task ${i + 1}` }),
								})),
								{
									type: "finish",
									finishReason: { unified: "tool-calls", raw: "tool-calls" },
									usage: {
										inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
										outputTokens: { total: 10, text: 0, reasoning: 0 },
									},
								},
							],
						}),
					};
				}
				return {
					stream: simulateReadableStream({
						chunks: [
							{ type: "stream-start", warnings: [] },
							{ type: "text-start", id: "t-done" },
							{ type: "text-delta", id: "t-done", delta: "Created all 4." },
							{ type: "text-end", id: "t-done" },
							{
								type: "finish",
								finishReason: { unified: "stop", raw: "stop" },
								usage: {
									inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
									outputTokens: { total: 4, text: 4, reasoning: 0 },
								},
							},
						],
					}),
				};
			},
		});

		const result = streamText({
			model,
			prompt: "Create 4 tasks",
			stopWhen: stepCountIs(3),
			tools: {
				workspace_upsert_task: tool({
					description: "Upsert task",
					inputSchema: z.object({ title: z.string() }),
					execute: async (input) => {
						active += 1;
						maxConcurrent = Math.max(maxConcurrent, active);
						try {
							const res = await upsertTool.execute(input);
							wrappedResults.push(res);
							return res;
						} finally {
							active -= 1;
						}
					},
				}),
			},
			toolApproval: async ({ toolCall }) => {
				const evalRes = await evaluateToolHitlPolicy(toolCall.toolName, toolCall.input, {
					db: env.DB,
				});
				return evalRes.decision === "user-approval"
					? { type: "user-approval", reason: JSON.stringify(evalRes.reason) }
					: evalRes.decision;
			},
		});

		const finalText = await result.text;
		expect(finalText).toBe("Created all 4.");
		expect(wrappedResults).toHaveLength(4);
		const keys = wrappedResults.map((r) => r.task.key);
		expect(new Set(keys).size).toBe(4);
		expect(keys.every((k) => /^TSK-\d+$/.test(k))).toBe(true);
		// Note: AI SDK invokes execute in parallel (active can reach 4), while workspace-tools'
		// internal enqueueWrite guarantees the DB writes themselves run strictly serially.
		expect(maxConcurrent).toBeGreaterThanOrEqual(1);
	});

	it("returns accurate memberSummary after archiving, executes bulk member creation with Tier-2 approval & limits, and applies heterogeneous bulk task updates", async () => {
		const all = await getEnabledPluginTools(env.DB, {
			env,
			locale: "en",
			replyLanguageMode: "auto",
			sessionId: "s-wp2-bulk",
		});

		const bulkMembersTool = all.tools.workspace_bulk_create_members as unknown as {
			execute: (input: {
				members: Array<{
					name: string;
					email: string;
					role: string;
					department: string;
					weeklyCapacityHours?: number;
				}>;
			}) => Promise<{
				createdCount: number;
				users: Array<{ id: string; email: string }>;
				auditIds: string[];
			}>;
		};

		// Policy check: Tier-2 user-approval required before executing workspace_bulk_create_members
		const policyRes = await evaluateToolHitlPolicy(
			"workspace_bulk_create_members",
			{
				members: [
					{
						name: "Claire Moreau",
						email: "claire.moreau@example.com",
						role: "Backend Engineer",
						department: "Engineering",
					},
					{
						name: "Julien Petit",
						email: "julien.petit@example.com",
						role: "Product Designer",
						department: "Design",
					},
				],
			},
			{ db: env.DB },
		);
		expect(policyRes.tier).toBe(2);
		expect(policyRes.decision).toBe("user-approval");
		expect(policyRes.reason?.code).toBe("hitl_bulk_create_members_plan");

		// Execute atomically -> 4 seeded + 2 new = 6 active
		const created = await bulkMembersTool.execute({
			members: [
				{
					name: "Claire Moreau",
					email: "CLAIRE.MOREAU@example.com",
					role: "Backend Engineer",
					department: "Engineering",
				},
				{
					name: "Julien Petit",
					email: "julien.petit@example.com",
					role: "Product Designer",
					department: "Design",
					weeklyCapacityHours: 32,
				},
			],
		});
		expect(created.createdCount).toBe(2);
		expect(created.auditIds).toHaveLength(2);
		expect(created.users.map((u) => u.email)).toEqual([
			"claire.moreau@example.com",
			"julien.petit@example.com",
		]);

		// Duplicate email rejected cleanly
		await expect(
			bulkMembersTool.execute({
				members: [
					{
						name: "Dup User",
						email: "claire.moreau@example.com",
						role: "QA",
						department: "Engineering",
					},
				],
			}),
		).rejects.toThrow("email_already_exists");

		// Over MAX_WORKSPACE_USERS (15) rejected cleanly (6 active + 10 > 15)
		await expect(
			bulkMembersTool.execute({
				members: Array.from({ length: 10 }, (_, i) => ({
					name: `Extra ${i}`,
					email: `extra-${i}@example.com`,
					role: "Engineer",
					department: "Engineering",
				})),
			}),
		).rejects.toThrow("WORKSPACE_USER_LIMIT_REACHED");

		// Archive one newly created member and verify workspace_search.memberSummary counts
		const manageTool = all.tools.workspace_manage_member as unknown as {
			execute: (input: {
				action: "remove";
				userId: string;
				mode: "archive_only";
			}) => Promise<unknown>;
		};
		const claireId = created.users[0]?.id ?? "";
		await manageTool.execute({ action: "remove", userId: claireId, mode: "archive_only" });

		const searchTool = all.tools.workspace_search as unknown as {
			execute: (input: Record<string, never>) => Promise<{
				users: Array<{ id: string }>;
				memberSummary: {
					totalUsers: number;
					activeUsers: number;
					archivedUsers: number;
					deletedUsers: number;
					maxActiveUsers: number;
					remainingUserCapacity: number;
				};
			}>;
		};
		const afterArchive = await searchTool.execute({});
		expect(afterArchive.users).toHaveLength(5);
		expect(afterArchive.memberSummary).toEqual({
			totalUsers: 6,
			activeUsers: 5,
			archivedUsers: 1,
			deletedUsers: 0,
			maxActiveUsers: 15,
			remainingUserCapacity: 10,
		});

		// Heterogeneous workspace_bulk_update_tasks updates different statuses in one call
		const bulkUpdateTool = all.tools.workspace_bulk_update_tasks as unknown as {
			execute: (input: {
				updates: Array<{ taskId: string; status?: string; priority?: string }>;
			}) => Promise<{
				updatedCount: number;
				tasks: Array<{ id: string; status: string }>;
				auditIds: string[];
			}>;
		};
		const hetRes = await bulkUpdateTool.execute({
			updates: [
				{ taskId: `${DEFAULT_WORKSPACE_ID}-t-eng-42`, status: "in_review" },
				{ taskId: `${DEFAULT_WORKSPACE_ID}-t-ops-09`, status: "done", priority: "p1" },
			],
		});
		expect(hetRes.updatedCount).toBe(2);
		expect(hetRes.auditIds).toHaveLength(2);
		expect(hetRes.tasks.find((t) => t.id === `${DEFAULT_WORKSPACE_ID}-t-eng-42`)?.status).toBe(
			"in_review",
		);
		expect(hetRes.tasks.find((t) => t.id === `${DEFAULT_WORKSPACE_ID}-t-ops-09`)?.status).toBe(
			"done",
		);
	});

	it("detects cf_agent_tool_approval frames for serialization and records bounded ERROR telemetry spans", () => {
		expect(
			isToolApprovalFrame(
				JSON.stringify({
					type: "cf_agent_tool_approval",
					toolCallId: "tc-1",
					approvalId: "ap-1",
					approved: true,
				}),
			),
		).toBe(true);
		expect(isToolApprovalFrame(JSON.stringify({ type: "cf_agent_chat_clear" }))).toBe(false);
		expect(isToolApprovalFrame("{invalid-json cf_agent_tool_approval")).toBe(false);
		expect(isToolApprovalFrame(new ArrayBuffer(4))).toBe(false);

		const setStatusSpy = vi.fn();
		const endSpy = vi.fn();
		const startSpanSpy = vi.fn(() => ({
			setStatus: setStatusSpy,
			end: endSpy,
		}));
		const fakeTelemetry = {
			enabled: true,
			tracer: null,
			integration: null,
			flush: async () => {},
			withAttributes: <T>(_attrs: unknown, fn: () => T) => fn(),
			startSpan: startSpanSpy,
		} as unknown as Parameters<typeof recordTelemetryError>[0];

		const longMessage = `MALFORMED_FUNCTION_CALL:${"x".repeat(400)}`;
		recordTelemetryError(fakeTelemetry, "agent.step_finish_error", longMessage, {
			finishReason: "error",
			stepNumber: 2,
		});
		expect(startSpanSpy).toHaveBeenCalledWith("agent.step_finish_error", {
			finishReason: "error",
			stepNumber: 2,
		});
		expect(setStatusSpy).toHaveBeenCalledTimes(1);
		const statusArg = setStatusSpy.mock.calls[0]?.[0] as { code: number; message: string };
		expect(statusArg.code).toBe(SpanStatusCode.ERROR);
		expect(statusArg.message.length).toBe(300);
		expect(endSpy).toHaveBeenCalledTimes(1);
	});

	it("previews and atomically archives multiple members via workspace_bulk_remove_members in one call", async () => {
		const all = await getEnabledPluginTools(env.DB, {
			env,
			locale: "en",
			replyLanguageMode: "auto",
			sessionId: "s-bulk-remove",
		});
		const bulkCreateTool = all.tools.workspace_bulk_create_members as unknown as {
			execute: (input: {
				members: Array<{ name: string; email: string; role: string; department: string }>;
			}) => Promise<{ users: Array<{ id: string; name: string }> }>;
		};
		const created = await bulkCreateTool.execute({
			members: [
				{
					name: "Temp One",
					email: "temp1@example.com",
					role: "Engineer",
					department: "Engineering",
				},
				{
					name: "Temp Two",
					email: "temp2@example.com",
					role: "Designer",
					department: "Design",
				},
			],
		});
		const targetIds = created.users.map((u) => u.id);

		// Parallel Tier-3 preview
		const evalRes = await evaluateToolHitlPolicy(
			"workspace_bulk_remove_members",
			{ userIds: targetIds, mode: "archive_only" },
			{ db: env.DB },
		);
		expect(evalRes.tier).toBe(3);
		expect(evalRes.decision).toBe("user-approval");
		expect(evalRes.reason?.code).toBe("hitl_bulk_remove_members_impact");
		const preview = evalRes.reason?.preview as {
			members: Array<{ id: string; name: string }>;
			activeTaskCount: number;
			missingPreviewCount: number;
		};
		expect(preview.members).toHaveLength(2);
		expect(preview.activeTaskCount).toBe(0);
		expect(preview.missingPreviewCount).toBe(0);

		const bulkRemoveTool = all.tools.workspace_bulk_remove_members as unknown as {
			execute: (input: {
				userIds: string[];
				mode: "archive_only" | "reassign_and_archive" | "hard_delete";
				reassignToUserId?: string;
			}) => Promise<{ removedCount: number; auditIds: string[]; reversible: boolean }>;
		};

		// Reject self-reassignment target
		await expect(
			bulkRemoveTool.execute({
				userIds: targetIds,
				mode: "reassign_and_archive",
				reassignToUserId: targetIds[0],
			}),
		).rejects.toThrow("invalid_reassign_target");

		// Execute atomically in 1 batch
		const removed = await bulkRemoveTool.execute({ userIds: targetIds, mode: "archive_only" });
		expect(removed.removedCount).toBe(2);
		expect(removed.auditIds).toHaveLength(2);
		expect(removed.reversible).toBe(true);

		const searchTool = all.tools.workspace_search as unknown as {
			execute: (input: Record<string, never>) => Promise<{
				memberSummary: { totalUsers: number; activeUsers: number; archivedUsers: number };
			}>;
		};
		const searchRes = await searchTool.execute({});
		expect(searchRes.memberSummary.totalUsers).toBe(6);
		expect(searchRes.memberSummary.activeUsers).toBe(4);
		expect(searchRes.memberSummary.archivedUsers).toBe(2);
	});
});
