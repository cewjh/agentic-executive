import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import schemaSql from "../../migrations/0001_initial_schema.sql?raw";
import migration0002Sql from "../../migrations/0002_kb_document_summary.sql?raw";
import migration0003Sql from "../../migrations/0003_task_key_counter.sql?raw";
import migration0004Sql from "../../migrations/0004_workspace_isolation.sql?raw";
import migration0005Sql from "../../migrations/0005_scheduled_automations_and_inbox.sql?raw";
import { listPluginsWithState, setPluginEnabled } from "../../src/plugins/registry";
import {
	EMBEDDING_DIMENSIONS,
	GLOBAL_MAX_ACTIVE_VECTORS,
	MAX_AGENT_STEPS,
	MAX_DAILY_CHAT_TURNS,
	MAX_DAILY_KB_UPLOADS,
	MAX_DOC_CHUNKS,
	MAX_WORKSPACE_KB_DOCS,
	MAX_WORKSPACE_KB_MEMORIES,
	MAX_WORKSPACE_TASKS,
	MAX_WORKSPACE_USERS,
} from "../../src/shared/constants";
import type { PluginSummary, TaskWithDerived, User } from "../../src/shared/types";
import { handleScheduledCleanup, purgeWorkspace } from "../../src/worker/cleanup/reaper";
import {
	countGlobalActiveVectors,
	getUtcDayString,
	reserveChatTurn,
	reserveKbUpload,
} from "../../src/worker/db/queries";
import { seedDemoData } from "../../src/worker/db/seed";
import type { AppEnv } from "../../src/worker/env";
import worker from "../../src/worker/index";
import { loadKnowledgeManifest } from "../../src/worker/kb/manifest";
import { hybridSearchKnowledge } from "../../src/worker/kb/retrieval";
import {
	createDocumentUpload,
	deleteMemory,
	listDocuments,
	listMemories,
	saveMemory,
	undoKbAuditAction,
	type VectorMutator,
} from "../../src/worker/kb/service";
import {
	checkChatBurstLimits,
	checkRateLimit,
	jsonRateLimitResponse,
} from "../../src/worker/security/rate-limit";
import {
	createTask,
	createTasksBulk,
	createUser,
	listTasks,
	listUsers,
	undoAuditAction,
} from "../../src/worker/workspace/service";

const TEST_ENV: AppEnv = { ...env, ENVIRONMENT: "local" };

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

let sessionIpCounter = 0;

async function bootstrapSession(
	runtimeEnv: AppEnv = TEST_ENV,
	origin = "http://localhost",
): Promise<{ workspaceId: string; cookie: string }> {
	sessionIpCounter += 1;
	const res = await worker.fetch(
		new Request(`${origin}/api/session`, {
			headers: { "cf-connecting-ip": `198.51.100.${sessionIpCounter}` },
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

function makeFakeVec(seed = 1): number[] {
	return Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i === 0 ? seed : 0));
}

function makeFakeAi() {
	return {
		async run(_model: string, input: unknown) {
			const count =
				input && typeof input === "object" && "input" in input && Array.isArray(input.input)
					? input.input.length
					: 1;
			return {
				data: Array.from({ length: count }, (_, index) => ({
					index,
					embedding: makeFakeVec(1),
				})),
			};
		},
	};
}

function makeTrackedVectorIndex(): VectorMutator & {
	deleted: string[];
	upserted: Array<{ id: string; metadata?: Record<string, string> }>;
	queries: Array<{ topK: number; filter?: Record<string, string | number | boolean> }>;
} {
	const store = new Map<string, { values: number[]; metadata?: Record<string, string> }>();
	const deleted: string[] = [];
	const upserted: Array<{ id: string; metadata?: Record<string, string> }> = [];
	const queries: Array<{ topK: number; filter?: Record<string, string | number | boolean> }> = [];
	return {
		deleted,
		upserted,
		queries,
		async upsert(vectors) {
			for (const v of vectors) {
				store.set(v.id, { values: v.values, metadata: v.metadata });
				upserted.push({ id: v.id, metadata: v.metadata });
			}
		},
		async deleteByIds(ids) {
			for (const id of ids) {
				store.delete(id);
				deleted.push(id);
			}
		},
		async query(_vec, opts) {
			queries.push({ topK: opts.topK, filter: opts.filter });
			const matches = [...store.entries()]
				.filter(([, entry]) => {
					if (!opts.filter) return true;
					return Object.entries(opts.filter).every(
						([k, expected]) => entry.metadata?.[k] === expected,
					);
				})
				.slice(0, opts.topK)
				.map(([id]) => ({ id, score: 0.91 }));
			return { matches };
		},
	};
}

function makeMockRateLimit(limit: number): RateLimit {
	const counts = new Map<string, number>();
	return {
		async limit({ key }: { key: string }) {
			const next = (counts.get(key) ?? 0) + 1;
			counts.set(key, next);
			return { success: next <= limit };
		},
	};
}

describe("Multi-tenant isolation, rate limits, quotas, security guards & TTL reaper", () => {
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

	describe("1. Cross-tenant data isolation (wsA vs wsB)", () => {
		it("isolates tasks, users, plugins, KB docs/chunks/memories, manifest, hybrid search, attachments & workflow SSE", async () => {
			const wsA = await bootstrapSession();
			const wsB = await bootstrapSession();
			expect(wsA.workspaceId).not.toBe(wsB.workspaceId);

			// Users & Tasks (same email & explicit key allowed in separate workspaces)
			const userA = await createUser(
				env.DB,
				{
					name: "Alice Tenant",
					email: "shared@example.com",
					role: "Lead",
					department: "Ops",
					weeklyCapacityHours: 40,
				},
				new Date(),
				wsA.workspaceId,
			);
			const userB = await createUser(
				env.DB,
				{
					name: "Bob Tenant",
					email: "shared@example.com",
					role: "Lead",
					department: "Ops",
					weeklyCapacityHours: 40,
				},
				new Date(),
				wsB.workspaceId,
			);
			expect((await listUsers(env.DB, wsA.workspaceId)).map((u) => u.id)).toContain(userA.user.id);
			expect((await listUsers(env.DB, wsA.workspaceId)).map((u) => u.id)).not.toContain(
				userB.user.id,
			);

			await createTask(
				env.DB,
				{
					key: "ISO-1",
					title: "Secret A Task",
					description: "",
					status: "todo",
					priority: "p0",
					assigneeId: userA.user.id,
					estimatedHours: 4,
					dueDate: null,
				},
				new Date(),
				wsA.workspaceId,
			);
			await createTask(
				env.DB,
				{
					key: "ISO-1",
					title: "Secret B Task",
					description: "",
					status: "todo",
					priority: "p1",
					assigneeId: userB.user.id,
					estimatedHours: 4,
					dueDate: null,
				},
				new Date(),
				wsB.workspaceId,
			);
			expect(
				(await listTasks(env.DB, {}, new Date(), wsA.workspaceId)).map((t) => t.title),
			).toContain("Secret A Task");
			expect(
				(await listTasks(env.DB, {}, new Date(), wsA.workspaceId)).map((t) => t.title),
			).not.toContain("Secret B Task");

			// Plugin toggles are isolated per workspace
			await setPluginEnabled(env.DB, TEST_ENV, "workspace-hub", false, new Date(), wsA.workspaceId);
			const pluginsA = await listPluginsWithState(env.DB, TEST_ENV, wsA.workspaceId);
			const pluginsB = await listPluginsWithState(env.DB, TEST_ENV, wsB.workspaceId);
			expect(pluginsA.find((p) => p.id === "workspace-hub")?.enabled).toBe(false);
			expect(pluginsB.find((p) => p.id === "workspace-hub")?.enabled).toBe(true);

			// KB docs, chunks, FTS5 v2, memories, manifest & hybrid search filter
			const docsIndex = makeTrackedVectorIndex();
			const memoriesIndex = makeTrackedVectorIndex();
			const ai = makeFakeAi();
			const workflow = { create: vi.fn(async () => ({ id: "wf-tenant-a" })) };

			const uploadA = await createDocumentUpload(
				{ db: env.DB, bucket: env.KB_BUCKET, ai, docsIndex, memoriesIndex, workflow },
				{
					filename: "alpha-secret.md",
					mimeType: "text/markdown",
					bytes: new TextEncoder().encode("Project Helios launch code 4815.").buffer,
					title: "Helios Policy",
					locale: "en",
					workspaceId: wsA.workspaceId,
				},
			);
			expect(uploadA.document.r2Key).toContain(`workspaces/${wsA.workspaceId}/kb-docs/`);

			const ts = new Date().toISOString();
			const chunkA = `${uploadA.document.id}:0`;
			await env.DB.batch([
				env.DB.prepare(
					"UPDATE kb_documents SET status = 'active', chunk_count = 1 WHERE id = ? AND workspace_id = ?",
				).bind(uploadA.document.id, wsA.workspaceId),
				env.DB.prepare(
					"INSERT INTO kb_document_chunks (id, workspace_id, document_id, chunk_index, content, heading, token_estimate, status, created_at) VALUES (?, ?, ?, 0, ?, 'Helios', 8, 'active', ?)",
				).bind(
					chunkA,
					wsA.workspaceId,
					uploadA.document.id,
					"Project Helios launch code 4815.",
					ts,
				),
				env.DB.prepare(
					"INSERT INTO kb_document_chunks_fts_v2 (chunk_id, workspace_id, content, heading) VALUES (?, ?, ?, ?)",
				).bind(chunkA, wsA.workspaceId, "Project Helios launch code 4815.", "Helios"),
			]);
			await docsIndex.upsert([
				{ id: chunkA, values: makeFakeVec(1), metadata: { workspace_id: wsA.workspaceId } },
			]);

			const memA = await saveMemory(
				{ db: env.DB, ai, memoriesIndex },
				{
					kind: "rule",
					content: "Helios budget ceiling is 900k",
					source: "chat",
					workspaceId: wsA.workspaceId,
				},
			);
			expect(memoriesIndex.upserted[0]?.metadata).toEqual({ workspace_id: wsA.workspaceId });

			// wsB sees zero docs/memories in list & manifest
			expect(await listDocuments(env.DB, {}, wsB.workspaceId)).toHaveLength(0);
			expect(await listMemories(env.DB, {}, wsB.workspaceId)).toHaveLength(0);
			const manifestA = await loadKnowledgeManifest(env.DB, wsA.workspaceId);
			const manifestB = await loadKnowledgeManifest(env.DB, wsB.workspaceId);
			expect(manifestA.totalActiveDocuments).toBe(1);
			expect(manifestA.totalActiveMemories).toBe(1);
			expect(manifestB.totalActiveDocuments).toBe(0);
			expect(manifestB.totalActiveMemories).toBe(0);

			// Hybrid search passes workspace_id filter to BOTH Vectorize indexes & isolates results
			const searchB = await hybridSearchKnowledge(
				{ db: env.DB, ai, docsIndex, memoriesIndex },
				{ query: "Helios launch budget", workspaceId: wsB.workspaceId },
			);
			expect(searchB.docs).toHaveLength(0);
			expect(searchB.memories).toHaveLength(0);
			expect(docsIndex.queries.at(-1)?.filter).toEqual({ workspace_id: wsB.workspaceId });
			expect(memoriesIndex.queries.at(-1)?.filter).toEqual({ workspace_id: wsB.workspaceId });

			const searchA = await hybridSearchKnowledge(
				{ db: env.DB, ai, docsIndex, memoriesIndex },
				{ query: "Helios launch budget", workspaceId: wsA.workspaceId },
			);
			expect(searchA.docs.map((d) => d.chunkId)).toContain(chunkA);
			expect(searchA.memories.map((m) => m.id)).toContain(memA.memory.id);

			// HTTP API cross-tenant checks: tasks, plugins, KB SSE ownership
			const tasksResB = await worker.fetch(
				new Request("http://localhost/api/workspace/tasks", {
					headers: { Cookie: wsB.cookie },
				}),
				TEST_ENV,
				createMockCtx(),
			);
			const tasksBodyB = (await tasksResB.json()) as { tasks: TaskWithDerived[] };
			expect(tasksBodyB.tasks.some((t) => t.title === "Secret A Task")).toBe(false);

			const pluginsResB = await worker.fetch(
				new Request("http://localhost/api/plugins", { headers: { Cookie: wsB.cookie } }),
				TEST_ENV,
				createMockCtx(),
			);
			const pluginsBodyB = (await pluginsResB.json()) as { plugins: PluginSummary[] };
			expect(pluginsBodyB.plugins.find((p) => p.id === "workspace-hub")?.enabled).toBe(true);

			// Workflow SSE ownership guard: wsB cannot subscribe to wsA's workflowId
			const sseCross = await worker.fetch(
				new Request(`http://localhost/api/kb/ingest/${uploadA.workflowId}/events`, {
					headers: { Cookie: wsB.cookie },
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(sseCross.status).toBe(404);

			// Chat attachments IDOR: wsB cannot read or destroy wsA's uploaded file
			const form = new FormData();
			form.append("sessionId", "thread-test01");
			form.append("file", new File(["top secret"], "secret.txt", { type: "text/plain" }));
			const upRes = await worker.fetch(
				new Request("http://localhost/api/chat/attachments", {
					method: "POST",
					headers: { Cookie: wsA.cookie },
					body: form,
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(upRes.status).toBe(201);
			const ref = (await upRes.json()) as { fileId: string; r2Key: string };
			expect(ref.r2Key).toBe(
				`workspaces/${wsA.workspaceId}/chat-attachments/thread-test01/${ref.fileId}`,
			);

			const idorGet = await worker.fetch(
				new Request(`http://localhost/api/chat/attachments/thread-test01/${ref.fileId}`, {
					headers: { Cookie: wsB.cookie },
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(idorGet.status).toBe(404);

			// DELETE is scoped to wsB's prefix (idempotent R2 delete); wsA's object must remain untouched
			await worker.fetch(
				new Request(`http://localhost/api/chat/attachments/thread-test01/${ref.fileId}`, {
					method: "DELETE",
					headers: { Cookie: wsB.cookie },
				}),
				TEST_ENV,
				createMockCtx(),
			);
			const ownerGet = await worker.fetch(
				new Request(`http://localhost/api/chat/attachments/thread-test01/${ref.fileId}`, {
					headers: { Cookie: wsA.cookie },
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(ownerGet.status).toBe(200);
			expect(await ownerGet.text()).toBe("top secret");

			// default-thread is rejected on chat attachments
			const defaultThreadForm = new FormData();
			defaultThreadForm.append("sessionId", "default-thread");
			defaultThreadForm.append("file", new File(["x"], "a.txt", { type: "text/plain" }));
			const rejectDefault = await worker.fetch(
				new Request("http://localhost/api/chat/attachments", {
					method: "POST",
					headers: { Cookie: wsA.cookie },
					body: defaultThreadForm,
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(rejectDefault.status).toBe(400);

			// Users API check
			const usersResB = await worker.fetch(
				new Request("http://localhost/api/workspace/users", { headers: { Cookie: wsB.cookie } }),
				TEST_ENV,
				createMockCtx(),
			);
			const usersBodyB = (await usersResB.json()) as { users: User[] };
			expect(usersBodyB.users.some((u) => u.id === userA.user.id)).toBe(false);
		});
	});

	describe("2. Signed session cookie & fail-closed secret", () => {
		it("rejects missing and tampered cookies with 401 session_required", async () => {
			const missing = await worker.fetch(
				new Request("http://localhost/api/workspace/tasks"),
				TEST_ENV,
				createMockCtx(),
			);
			expect(missing.status).toBe(401);
			expect(await missing.json()).toEqual({ ok: false, error: "session_required" });

			const valid = await bootstrapSession();
			// Flip 2nd-to-last char: 43rd base64url char holds 2 unused padding bits
			const flipped = valid.cookie.at(-2) === "A" ? "B" : "A";
			const tamperedCookie = `${valid.cookie.slice(0, -2)}${flipped}${valid.cookie.slice(-1)}`;
			const tampered = await worker.fetch(
				new Request("http://localhost/api/workspace/tasks", {
					headers: { Cookie: tamperedCookie },
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(tampered.status).toBe(401);
			expect(await tampered.json()).toEqual({ ok: false, error: "session_required" });
		});

		it("fails closed with 503 session_misconfigured in production when SESSION_SECRET is missing", async () => {
			const prodNoSecret: AppEnv = {
				...env,
				ENVIRONMENT: "production",
				SESSION_SECRET: undefined,
			};
			const viaWorker = await worker.fetch(
				new Request("http://localhost/api/session"),
				prodNoSecret,
				createMockCtx(),
			);
			expect(viaWorker.status).toBe(503);
			expect(await viaWorker.json()).toEqual({ ok: false, error: "session_misconfigured" });

			// Verify deployed wrangler.jsonc config (ENVIRONMENT=production, no SESSION_SECRET) also fails closed
			const viaExports = await exports.default.fetch("http://localhost/api/session");
			expect(viaExports.status).toBe(503);
			expect(await viaExports.json()).toEqual({ ok: false, error: "session_misconfigured" });
		});

		it("rejects stale post-reset or evicted signed cookies with 401 session_required on API and /agents/*", async () => {
			const session = await bootstrapSession();
			// Delete the workspace row (simulating TTL reaper, LRU eviction, or session reset)
			await env.DB.prepare("DELETE FROM workspaces WHERE id = ?").bind(session.workspaceId).run();

			const apiRes = await worker.fetch(
				new Request("http://localhost/api/workspace/tasks", {
					headers: { Cookie: session.cookie },
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(apiRes.status).toBe(401);
			expect(await apiRes.json()).toEqual({ ok: false, error: "session_required" });

			const agentRes = await worker.fetch(
				new Request(
					`http://localhost/agents/executive-chat-agent/${session.workspaceId}--thread-1234`,
					{
						headers: {
							Origin: "http://localhost",
							"Sec-Fetch-Site": "same-origin",
							Cookie: session.cookie,
						},
					},
				),
				TEST_ENV,
				createMockCtx(),
			);
			expect(agentRes.status).toBe(401);
			expect(await agentRes.json()).toEqual({ ok: false, error: "session_required" });

			// Verify workspace row was NOT recreated as an orphan
			const row = await env.DB.prepare("SELECT id FROM workspaces WHERE id = ?")
				.bind(session.workspaceId)
				.first();
			expect(row).toBeNull();
		});

		it("rejects cross-origin mutating requests with 403 forbidden_origin", async () => {
			const session = await bootstrapSession();
			const res = await worker.fetch(
				new Request("http://localhost/api/workspace/tasks", {
					method: "POST",
					headers: {
						Cookie: session.cookie,
						Origin: "https://evil.example",
						"Content-Type": "application/json",
					},
					body: JSON.stringify({ title: "CSRF attempt" }),
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(res.status).toBe(403);
			expect(await res.json()).toEqual({ ok: false, error: "forbidden_origin" });
		});
	});

	describe("3. routeAgentRequest CSWSH & room-name guards", () => {
		it("blocks missing/mismatched Origin, cross-site Sec-Fetch-Site, default-thread, cross-tenant room & unknown DO", async () => {
			const wsA = await bootstrapSession();
			const wsB = await bootstrapSession();

			// Missing Origin on WS upgrade -> 403
			const missingOrigin = await worker.fetch(
				new Request(
					`http://localhost/agents/executive-chat-agent/${wsA.workspaceId}--thread-1234`,
					{
						headers: { Upgrade: "websocket", Cookie: wsA.cookie },
					},
				),
				TEST_ENV,
				createMockCtx(),
			);
			expect(missingOrigin.status).toBe(403);

			// Mismatched Origin on WS upgrade -> 403
			const mismatchOrigin = await worker.fetch(
				new Request(
					`http://localhost/agents/executive-chat-agent/${wsA.workspaceId}--thread-1234`,
					{
						headers: {
							Upgrade: "websocket",
							Origin: "https://attacker.example",
							Cookie: wsA.cookie,
						},
					},
				),
				TEST_ENV,
				createMockCtx(),
			);
			expect(mismatchOrigin.status).toBe(403);

			// Sec-Fetch-Site: cross-site with matching Origin -> 403
			const crossSite = await worker.fetch(
				new Request(
					`http://localhost/agents/executive-chat-agent/${wsA.workspaceId}--thread-1234`,
					{
						headers: {
							Upgrade: "websocket",
							Origin: "http://localhost",
							"Sec-Fetch-Site": "cross-site",
							Cookie: wsA.cookie,
						},
					},
				),
				TEST_ENV,
				createMockCtx(),
			);
			expect(crossSite.status).toBe(403);

			// default-thread room name -> 403
			const defaultRoom = await worker.fetch(
				new Request(
					`http://localhost/agents/executive-chat-agent/${wsA.workspaceId}--default-thread`,
					{
						headers: {
							Origin: "http://localhost",
							"Sec-Fetch-Site": "same-origin",
							Cookie: wsA.cookie,
						},
					},
				),
				TEST_ENV,
				createMockCtx(),
			);
			expect(defaultRoom.status).toBe(403);

			// Cross-workspace room access (wsA room with wsB cookie) -> 403
			const crossRoom = await worker.fetch(
				new Request(
					`http://localhost/agents/executive-chat-agent/${wsA.workspaceId}--thread-1234`,
					{
						headers: {
							Origin: "http://localhost",
							"Sec-Fetch-Site": "same-origin",
							Cookie: wsB.cookie,
						},
					},
				),
				TEST_ENV,
				createMockCtx(),
			);
			expect(crossRoom.status).toBe(403);

			// Unknown DO binding name -> 404 or rejected by routeAgentRequest (400)
			const unknownDo = await worker.fetch(
				new Request(`http://localhost/agents/non-existent-agent/${wsA.workspaceId}--thread-1234`, {
					headers: { Cookie: wsA.cookie },
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect([400, 404]).toContain(unknownDo.status);

			// WorkspaceHubAgent: mismatched workspaceId -> 403 forbidden_room
			const crossHub = await worker.fetch(
				new Request(`http://localhost/agents/workspace-hub-agent/${wsA.workspaceId}`, {
					headers: {
						Origin: "http://localhost",
						"Sec-Fetch-Site": "same-origin",
						Cookie: wsB.cookie,
					},
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(crossHub.status).toBe(403);
			expect(await crossHub.json()).toEqual({ ok: false, error: "forbidden_room" });

			// WorkspaceHubAgent: suffixed room name (non-exact workspaceId) -> 403 forbidden_room
			const suffixedHub = await worker.fetch(
				new Request(`http://localhost/agents/workspace-hub-agent/${wsA.workspaceId}--extra`, {
					headers: {
						Origin: "http://localhost",
						"Sec-Fetch-Site": "same-origin",
						Cookie: wsA.cookie,
					},
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(suffixedHub.status).toBe(403);
			expect(await suffixedHub.json()).toEqual({ ok: false, error: "forbidden_room" });

			// WorkspaceHubAgent: missing Origin on WS upgrade -> 403
			const hubMissingOrigin = await worker.fetch(
				new Request(`http://localhost/agents/workspace-hub-agent/${wsA.workspaceId}`, {
					headers: { Upgrade: "websocket", Cookie: wsA.cookie },
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect(hubMissingOrigin.status).toBe(403);

			// WorkspaceHubAgent: exact route.name === workspaceId passes guard
			const ownHub = await worker.fetch(
				new Request(`http://localhost/agents/workspace-hub-agent/${wsA.workspaceId}`, {
					headers: {
						Origin: "http://localhost",
						"Sec-Fetch-Site": "same-origin",
						Cookie: wsA.cookie,
					},
				}),
				TEST_ENV,
				createMockCtx(),
			);
			expect([401, 403]).not.toContain(ownHub.status);
		});
	});

	describe("4. Rate limits & atomic daily quotas", () => {
		it("enforces RL_CHAT_WS (2/10s), RL_CHAT_IP (12/60s), and RL_API 429 JSON + Retry-After", async () => {
			const wsEnv = {
				RL_CHAT_WS: makeMockRateLimit(2),
				RL_CHAT_IP: makeMockRateLimit(12),
			};
			expect(
				(await checkChatBurstLimits(wsEnv, "ws000000000000000000000001", "1.2.3.4")).allowed,
			).toBe(true);
			expect(
				(await checkChatBurstLimits(wsEnv, "ws000000000000000000000001", "1.2.3.4")).allowed,
			).toBe(true);
			const third = await checkChatBurstLimits(wsEnv, "ws000000000000000000000001", "1.2.3.4");
			expect(third).toEqual({ allowed: false, retryAfterSec: 10, code: "RATE_LIMITED" });

			const ipEnv = {
				RL_CHAT_WS: makeMockRateLimit(100),
				RL_CHAT_IP: makeMockRateLimit(12),
			};
			for (let i = 0; i < 12; i++) {
				expect((await checkChatBurstLimits(ipEnv, `ws-${i}`, "9.9.9.9")).allowed).toBe(true);
			}
			const ipBlocked = await checkChatBurstLimits(ipEnv, "ws-99", "9.9.9.9");
			expect(ipBlocked).toEqual({ allowed: false, retryAfterSec: 60, code: "RATE_LIMITED" });

			// checkRateLimit + jsonRateLimitResponse + live /api/* middleware RL_API
			const rlApi = makeMockRateLimit(1);
			const rlEnv: AppEnv = { ...TEST_ENV, RL_API: rlApi };
			const firstApi = await worker.fetch(
				new Request("http://localhost/api/session", {
					headers: { "cf-connecting-ip": "10.0.0.1" },
				}),
				rlEnv,
				createMockCtx(),
			);
			expect(firstApi.status).toBe(200);
			const secondApi = await worker.fetch(
				new Request("http://localhost/api/session", {
					headers: { "cf-connecting-ip": "10.0.0.1" },
				}),
				rlEnv,
				createMockCtx(),
			);
			expect(secondApi.status).toBe(429);
			expect(secondApi.headers.get("retry-after")).toBe("60");
			expect(await secondApi.json()).toEqual({
				ok: false,
				error: "RATE_LIMITED",
				retryAfterSec: 60,
			});

			const unitRl = await checkRateLimit(makeMockRateLimit(0), "ip:x", 10);
			expect(unitRl).toEqual({ allowed: false, retryAfterSec: 10, code: "RATE_LIMITED" });
			const resp = jsonRateLimitResponse(10);
			expect(resp.status).toBe(429);
			expect(resp.headers.get("retry-after")).toBe("10");
		});

		it("enforces atomic daily chat turn (50/day) and KB upload (5/day) quotas under concurrency", async () => {
			const wsId = "ws0000000000000000000000aa";
			const now = new Date("2026-12-21T12:00:00Z");
			const day = getUtcDayString(now);

			// Seed 49 used chat turns and fire 2 concurrent reserveChatTurn calls
			await env.DB.prepare(
				"INSERT INTO workspace_usage (workspace_id, day, chat_turns, kb_uploads) VALUES (?, ?, 49, 0)",
			)
				.bind(wsId, day)
				.run();

			const [c1, c2] = await Promise.all([
				reserveChatTurn(env.DB, wsId, MAX_DAILY_CHAT_TURNS, now),
				reserveChatTurn(env.DB, wsId, MAX_DAILY_CHAT_TURNS, now),
			]);
			const allowedCount = [c1, c2].filter((r) => r.allowed).length;
			expect(allowedCount).toBe(1);
			expect([c1, c2].find((r) => !r.allowed)?.quota.chatTurnsUsed).toBe(50);

			// 51st call is strictly rejected
			const extra = await reserveChatTurn(env.DB, wsId, MAX_DAILY_CHAT_TURNS, now);
			expect(extra.allowed).toBe(false);
			expect(extra.quota.chatTurnsUsed).toBe(50);

			// KB uploads: exactly 5 succeed, 6th rejected
			for (let i = 1; i <= MAX_DAILY_KB_UPLOADS; i++) {
				const r = await reserveKbUpload(env.DB, wsId, MAX_DAILY_KB_UPLOADS, now);
				expect(r.allowed).toBe(true);
				expect(r.quota.kbUploadsUsed).toBe(i);
			}
			const sixth = await reserveKbUpload(env.DB, wsId, MAX_DAILY_KB_UPLOADS, now);
			expect(sixth.allowed).toBe(false);
			expect(sixth.quota.kbUploadsUsed).toBe(5);
		});
	});

	describe("5. Per-workspace hard caps", () => {
		it("enforces user (15), task (50), memory (25, allowing NOOP), doc (5) & daily upload caps plus constant locks", async () => {
			expect(MAX_DOC_CHUNKS).toBe(30);
			expect(MAX_AGENT_STEPS).toBe(12);

			const wsId = "ws0000000000000000000000bb";
			const now = new Date("2026-12-21T12:00:00Z");
			const ts = now.toISOString();

			// 15 active users cap
			const userStmts = Array.from({ length: MAX_WORKSPACE_USERS }, (_, i) =>
				env.DB.prepare(
					`INSERT INTO users (id, workspace_id, name, email, role, department, weekly_capacity_hours, avatar_initials, status, created_at, updated_at)
					 VALUES (?, ?, ?, ?, 'Eng', 'Engineering', 40, 'EN', 'active', ?, ?)`,
				).bind(`${wsId}-u-${i}`, wsId, `User ${i}`, `u${i}@example.com`, ts, ts),
			);
			await env.DB.batch(userStmts);
			await expect(
				createUser(
					env.DB,
					{
						name: "Overflow User",
						email: "overflow@example.com",
						role: "Eng",
						department: "Engineering",
						weeklyCapacityHours: 40,
					},
					now,
					wsId,
				),
			).rejects.toMatchObject({ status: 409, code: "WORKSPACE_USER_LIMIT_REACHED" });

			// 50 active tasks cap (createTask + createTasksBulk)
			const taskStmts = Array.from({ length: MAX_WORKSPACE_TASKS - 1 }, (_, i) =>
				env.DB.prepare(
					`INSERT INTO tasks (id, workspace_id, key, title, description, status, priority, assignee_id, estimated_hours, due_date, record_state, created_at, updated_at)
					 VALUES (?, ?, ?, ?, '', 'todo', 'p2', NULL, 2, NULL, 'active', ?, ?)`,
				).bind(`${wsId}-t-${i}`, wsId, `CAP-${i}`, `Task ${i}`, ts, ts),
			);
			await env.DB.batch(taskStmts);

			// Bulk of 2 exceeds 50 (49 + 2 > 50)
			await expect(
				createTasksBulk(
					env.DB,
					[
						{
							title: "Bulk 1",
							description: "",
							status: "todo",
							priority: "p2",
							assigneeId: null,
							estimatedHours: 2,
							dueDate: null,
						},
						{
							title: "Bulk 2",
							description: "",
							status: "todo",
							priority: "p2",
							assigneeId: null,
							estimatedHours: 2,
							dueDate: null,
						},
					],
					now,
					wsId,
				),
			).rejects.toMatchObject({ status: 409, code: "WORKSPACE_TASK_LIMIT_REACHED" });

			// Single create reaches 50 cleanly, then 51st fails
			await createTask(
				env.DB,
				{
					title: "Task 50",
					description: "",
					status: "todo",
					priority: "p2",
					assigneeId: null,
					estimatedHours: 2,
					dueDate: null,
				},
				now,
				wsId,
			);
			await expect(
				createTask(
					env.DB,
					{
						title: "Task 51",
						description: "",
						status: "todo",
						priority: "p2",
						assigneeId: null,
						estimatedHours: 2,
						dueDate: null,
					},
					now,
					wsId,
				),
			).rejects.toMatchObject({ status: 409, code: "WORKSPACE_TASK_LIMIT_REACHED" });

			// 25 active + pending_conflict memories cap, while exact duplicate NOOP still succeeds
			const ai = makeFakeAi();
			const memoriesIndex = makeTrackedVectorIndex();
			const firstMem = await saveMemory(
				{ db: env.DB, ai, memoriesIndex },
				{ kind: "rule", content: "Duplicate safe rule", source: "chat", workspaceId: wsId },
				now,
			);
			const memStmts = Array.from({ length: MAX_WORKSPACE_KB_MEMORIES - 1 }, (_, i) =>
				env.DB.prepare(
					`INSERT INTO kb_memories (id, workspace_id, kind, content, content_hash, source, supersedes_id, conflict_with_id, status, expires_at, created_at, updated_at, last_used_at)
					 VALUES (?, ?, 'fact', ?, ?, 'chat', NULL, NULL, ?, NULL, ?, ?, NULL)`,
				).bind(
					`${wsId}-m-${i}`,
					wsId,
					`Memory ${i}`,
					`hash-${i}`,
					i === 0 ? "pending_conflict" : "active",
					ts,
					ts,
				),
			);
			await env.DB.batch(memStmts);

			const noopRes = await saveMemory(
				{ db: env.DB, ai, memoriesIndex },
				{ kind: "rule", content: "  duplicate safe rule  ", source: "chat", workspaceId: wsId },
				now,
			);
			expect(noopRes.outcome).toBe("NOOP");
			expect(noopRes.memory.id).toBe(firstMem.memory.id);

			await expect(
				saveMemory(
					{ db: env.DB, ai, memoriesIndex },
					{ kind: "fact", content: "Brand new 26th memory", source: "chat", workspaceId: wsId },
					now,
				),
			).rejects.toMatchObject({ status: 409, code: "WORKSPACE_MEMORY_LIMIT_REACHED" });

			// 5 active + indexing docs cap -> 409 WORKSPACE_DOC_LIMIT_REACHED
			const docsIndex = makeTrackedVectorIndex();
			const workflow = { create: vi.fn(async () => ({ id: "wf-cap" })) };
			const docStmts = Array.from({ length: MAX_WORKSPACE_KB_DOCS }, (_, i) =>
				env.DB.prepare(
					`INSERT INTO kb_documents (id, workspace_id, doc_family_id, version_ordinal, title, filename, mime_type, size_bytes, r2_key, content_hash, chunk_count, workflow_id, status, error_code, created_at, updated_at)
					 VALUES (?, ?, ?, 1, ?, ?, 'text/markdown', 10, ?, ?, 1, NULL, ?, NULL, ?, ?)`,
				).bind(
					`${wsId}-d-${i}`,
					wsId,
					`${wsId}-d-${i}`,
					`Doc ${i}`,
					`doc-${i}.md`,
					`workspaces/${wsId}/kb-docs/doc-${i}.md`,
					`doc-hash-${i}`,
					i === 0 ? "indexing" : "active",
					ts,
					ts,
				),
			);
			await env.DB.batch(docStmts);

			await expect(
				createDocumentUpload(
					{ db: env.DB, bucket: env.KB_BUCKET, ai, docsIndex, memoriesIndex, workflow },
					{
						filename: "doc-6.md",
						mimeType: "text/markdown",
						bytes: new TextEncoder().encode("Sixth doc content").buffer,
						locale: "en",
						workspaceId: wsId,
					},
					now,
				),
			).rejects.toMatchObject({ status: 409, code: "WORKSPACE_DOC_LIMIT_REACHED" });

			// Daily upload quota -> 429 DAILY_UPLOAD_QUOTA_EXCEEDED
			const wsQuota = "ws0000000000000000000000cc";
			await env.DB.prepare(
				"INSERT INTO workspace_usage (workspace_id, day, chat_turns, kb_uploads) VALUES (?, ?, 0, ?)",
			)
				.bind(wsQuota, getUtcDayString(now), MAX_DAILY_KB_UPLOADS)
				.run();
			await expect(
				createDocumentUpload(
					{ db: env.DB, bucket: env.KB_BUCKET, ai, docsIndex, memoriesIndex, workflow },
					{
						filename: "quota-hit.md",
						mimeType: "text/markdown",
						bytes: new TextEncoder().encode("Quota exceeded doc").buffer,
						locale: "en",
						workspaceId: wsQuota,
					},
					now,
				),
			).rejects.toMatchObject({ status: 429, code: "DAILY_UPLOAD_QUOTA_EXCEEDED" });
		});
	});

	describe("6. purgeWorkspace & handleScheduledCleanup (96h TTL + LRU eviction)", () => {
		it("reaps expired workspaces across D1, FTS5 v2, R2 & Vectorize while leaving active workspaces intact", async () => {
			const expiredWs = "ws0000000000000000000000e1";
			const activeWs = "ws0000000000000000000000a1";
			const pastDate = new Date(Date.now() - 100 * 3_600_000);
			const nowDate = new Date();
			const pastIso = pastDate.toISOString();

			await seedDemoData(env.DB, expiredWs, pastDate);
			await seedDemoData(env.DB, activeWs, nowDate);

			// Add KB doc + chunk + FTS5 v2 + memory + FTS5 v2 + usage + R2 object to expired workspace
			const docId = "doc-exp-1";
			const chunkId = "doc-exp-1:0";
			const memId = "mem-exp-1";
			const r2DocKey = `workspaces/${expiredWs}/kb-docs/${docId}/old.md`;
			const r2AttKey = `workspaces/${expiredWs}/chat-attachments/thread-1/att-1`;
			await env.KB_BUCKET.put(r2DocKey, "expired doc bytes");
			await env.KB_BUCKET.put(r2AttKey, "expired attachment bytes");

			await env.DB.batch([
				env.DB.prepare(
					`INSERT INTO kb_documents (id, workspace_id, doc_family_id, version_ordinal, title, filename, mime_type, size_bytes, r2_key, content_hash, chunk_count, workflow_id, status, error_code, created_at, updated_at)
					 VALUES (?, ?, ?, 1, 'Old Doc', 'old.md', 'text/markdown', 17, ?, 'h-exp', 1, NULL, 'active', NULL, ?, ?)`,
				).bind(docId, expiredWs, docId, r2DocKey, pastIso, pastIso),
				env.DB.prepare(
					`INSERT INTO kb_document_chunks (id, workspace_id, document_id, chunk_index, content, heading, token_estimate, status, created_at)
					 VALUES (?, ?, ?, 0, 'Expired chunk text', 'Old', 4, 'active', ?)`,
				).bind(chunkId, expiredWs, docId, pastIso),
				env.DB.prepare(
					"INSERT INTO kb_document_chunks_fts_v2 (chunk_id, workspace_id, content, heading) VALUES (?, ?, 'Expired chunk text', 'Old')",
				).bind(chunkId, expiredWs),
				env.DB.prepare(
					`INSERT INTO kb_memories (id, workspace_id, kind, content, content_hash, source, supersedes_id, conflict_with_id, status, expires_at, created_at, updated_at, last_used_at)
					 VALUES (?, ?, 'fact', 'Expired fact', 'mh-exp', 'chat', NULL, NULL, 'active', NULL, ?, ?, NULL)`,
				).bind(memId, expiredWs, pastIso, pastIso),
				env.DB.prepare(
					"INSERT INTO kb_memories_fts_v2 (memory_id, workspace_id, content) VALUES (?, ?, 'Expired fact')",
				).bind(memId, expiredWs),
				env.DB.prepare(
					"INSERT INTO workspace_usage (workspace_id, day, chat_turns, kb_uploads) VALUES (?, ?, 3, 1)",
				).bind(expiredWs, getUtcDayString(pastDate)),
				env.DB.prepare(
					`INSERT INTO job_runs (id, workspace_id, job_id, trigger_type, scheduled_for, status, summary_markdown, actions_json, skip_reason, error_code, error_message, started_at, finished_at)
					 VALUES (?, ?, ?, 'scheduled', ?, 'completed', 'Expired run', '[]', NULL, NULL, NULL, ?, ?)`,
				).bind("run-exp-1", expiredWs, `${expiredWs}-sched-brief`, pastIso, pastIso, pastIso),
				env.DB.prepare(
					`INSERT INTO job_idempotency_keys (key, workspace_id, job_id, run_id, created_at)
					 VALUES (?, ?, ?, ?, ?)`,
				).bind("idem-exp-1", expiredWs, `${expiredWs}-sched-brief`, "run-exp-1", pastIso),
			]);

			const docsIndex = makeTrackedVectorIndex();
			const memoriesIndex = makeTrackedVectorIndex();
			const reaperEnv: AppEnv = {
				...TEST_ENV,
				KB_DOCS_INDEX: docsIndex as unknown as VectorizeIndex,
				KB_MEMORIES_INDEX: memoriesIndex as unknown as VectorizeIndex,
			};

			const result = await handleScheduledCleanup({} as ScheduledController, reaperEnv);
			expect(result).toEqual({ reapedExpired: 1, reapedLru: 0 });

			// Vectorize deleteByIds called for expired chunk & memory
			expect(docsIndex.deleted).toContain(chunkId);
			expect(memoriesIndex.deleted).toContain(memId);

			// R2 objects deleted
			expect(await env.KB_BUCKET.get(r2DocKey)).toBeNull();
			expect(await env.KB_BUCKET.get(r2AttKey)).toBeNull();

			// All D1 rows for expired workspace removed
			for (const table of [
				"workspaces",
				"workspace_plugins",
				"workspace_usage",
				"users",
				"tasks",
				"kb_documents",
				"kb_document_chunks",
				"kb_memories",
				"scheduled_jobs",
				"job_runs",
				"inbox_items",
				"job_idempotency_keys",
			]) {
				const col = table === "workspaces" ? "id" : "workspace_id";
				const row = await env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE ${col} = ?`)
					.bind(expiredWs)
					.first<{ count: number }>();
				expect(row?.count, `${table} should be empty for expired workspace`).toBe(0);
			}
			const ftsDocCount = await env.DB.prepare(
				"SELECT COUNT(*) AS count FROM kb_document_chunks_fts_v2 WHERE workspace_id = ?",
			)
				.bind(expiredWs)
				.first<{ count: number }>();
			const ftsMemCount = await env.DB.prepare(
				"SELECT COUNT(*) AS count FROM kb_memories_fts_v2 WHERE workspace_id = ?",
			)
				.bind(expiredWs)
				.first<{ count: number }>();
			const counterCount = await env.DB.prepare(
				"SELECT COUNT(*) AS count FROM counters WHERE name = ?",
			)
				.bind(`task_key:${expiredWs}`)
				.first<{ count: number }>();
			expect(ftsDocCount?.count).toBe(0);
			expect(ftsMemCount?.count).toBe(0);
			expect(counterCount?.count).toBe(0);

			// Active workspace is untouched
			const activeWsRow = await env.DB.prepare("SELECT id FROM workspaces WHERE id = ?")
				.bind(activeWs)
				.first<{ id: string }>();
			expect(activeWsRow?.id).toBe(activeWs);
			expect(await listUsers(env.DB, activeWs)).toHaveLength(4);
		});

		it("enforces the 15-object R2 attachment cap per workspace (409 WORKSPACE_ATTACHMENT_LIMIT_REACHED)", async () => {
			const session = await bootstrapSession();
			const prefix = `workspaces/${session.workspaceId}/chat-attachments/thread-cap/`;
			const seededKeys: string[] = [];
			try {
				for (let i = 0; i < 15; i += 1) {
					const key = `${prefix}att-seed-${i}`;
					seededKeys.push(key);
					await env.KB_BUCKET.put(key, `seed-${i}`);
				}
				const form = new FormData();
				form.append("sessionId", "thread-cap");
				form.append("file", new File(["overflow"], "over.txt", { type: "text/plain" }));
				const res = await worker.fetch(
					new Request("http://localhost/api/chat/attachments", {
						method: "POST",
						headers: { Cookie: session.cookie },
						body: form,
					}),
					TEST_ENV,
					createMockCtx(),
				);
				expect(res.status).toBe(409);
				expect(await res.json()).toEqual({
					ok: false,
					error: "WORKSPACE_ATTACHMENT_LIMIT_REACHED",
				});
			} finally {
				await env.KB_BUCKET.delete(seededKeys);
			}
		});

		it("enforces MAX_WORKSPACE_KB_MEMORIES when undoing a deleted memory", async () => {
			const wsId = "ws0000000000000000000000dd";
			const now = new Date("2026-12-21T12:00:00Z");
			const ts = now.toISOString();
			const ai = makeFakeAi();
			const memoriesIndex = makeTrackedVectorIndex();

			const created = await saveMemory(
				{ db: env.DB, ai, memoriesIndex },
				{ kind: "fact", content: "Memory to delete and undo", source: "chat", workspaceId: wsId },
				now,
			);
			const deleted = await deleteMemory(
				{ db: env.DB, memoriesIndex },
				created.memory.id,
				now,
				wsId,
			);

			// Fill the workspace to MAX_WORKSPACE_KB_MEMORIES
			const fillerStmts = Array.from({ length: MAX_WORKSPACE_KB_MEMORIES }, (_, i) =>
				env.DB.prepare(
					`INSERT INTO kb_memories (id, workspace_id, kind, content, content_hash, source, supersedes_id, conflict_with_id, status, expires_at, created_at, updated_at, last_used_at)
					 VALUES (?, ?, 'fact', ?, ?, 'chat', NULL, NULL, 'active', NULL, ?, ?, NULL)`,
				).bind(`${wsId}-fill-${i}`, wsId, `Filler ${i}`, `fill-hash-${i}`, ts, ts),
			);
			await env.DB.batch(fillerStmts);

			await expect(
				undoKbAuditAction(
					{ db: env.DB, ai, docsIndex: makeTrackedVectorIndex(), memoriesIndex },
					deleted.auditId,
					now,
					wsId,
				),
			).rejects.toMatchObject({ status: 409, code: "WORKSPACE_MEMORY_LIMIT_REACHED" });
		});

		it("allows exactly one concurrent undoAuditAction and returns 409 already_undone for the other", async () => {
			const wsId = "ws0000000000000000000000f1";
			const now = new Date("2026-12-21T12:00:00Z");

			const created = await createTask(
				env.DB,
				{
					title: "Concurrent undo target",
					description: "",
					status: "todo",
					priority: "p2",
					assigneeId: null,
					estimatedHours: 2,
					dueDate: null,
				},
				now,
				wsId,
			);

			const results = await Promise.allSettled([
				undoAuditAction(env.DB, created.auditId, now, wsId),
				undoAuditAction(env.DB, created.auditId, now, wsId),
			]);
			const fulfilled = results.filter((r) => r.status === "fulfilled");
			const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
			expect(fulfilled).toHaveLength(1);
			expect(rejected).toHaveLength(1);
			expect(rejected[0]?.reason).toMatchObject({ status: 409, code: "already_undone" });

			const taskRow = await env.DB.prepare(
				"SELECT record_state FROM tasks WHERE id = ? AND workspace_id = ?",
			)
				.bind(created.task.id, wsId)
				.first<{ record_state: string }>();
			expect(taskRow?.record_state).toBe("deleted");

			const auditRow = await env.DB.prepare(
				"SELECT undone_at FROM audit_actions WHERE id = ? AND workspace_id = ?",
			)
				.bind(created.auditId, wsId)
				.first<{ undone_at: string | null }>();
			expect(auditRow?.undone_at).not.toBeNull();
		});

		it("cleans up R2, marks doc failed, and refunds quota & doc slot when workflow.create() throws", async () => {
			const wsId = "ws0000000000000000000000f2";
			const now = new Date("2026-12-21T12:00:00Z");
			const day = getUtcDayString(now);
			const ai = makeFakeAi();
			const docsIndex = makeTrackedVectorIndex();
			const memoriesIndex = makeTrackedVectorIndex();
			const failingWorkflow = {
				create: vi.fn(async () => {
					throw new Error("workflow_start_boom");
				}),
			};

			await expect(
				createDocumentUpload(
					{
						db: env.DB,
						bucket: env.KB_BUCKET,
						ai,
						docsIndex,
						memoriesIndex,
						workflow: failingWorkflow,
					},
					{
						filename: "broken-start.md",
						mimeType: "text/markdown",
						bytes: new TextEncoder().encode("Should clean up cleanly").buffer,
						locale: "en",
						workspaceId: wsId,
					},
					now,
				),
			).rejects.toThrow("workflow_start_boom");

			const docRow = await env.DB.prepare(
				"SELECT id, r2_key, status, error_code FROM kb_documents WHERE workspace_id = ? LIMIT 1",
			)
				.bind(wsId)
				.first<{ id: string; r2_key: string; status: string; error_code: string | null }>();
			expect(docRow).not.toBeNull();
			expect(docRow?.status).toBe("failed");
			expect(docRow?.error_code).toBe("KB_WORKFLOW_START_FAILED");

			// R2 object was deleted
			expect(await env.KB_BUCKET.get(docRow?.r2_key ?? "")).toBeNull();

			// Daily upload quota was refunded
			const usageRow = await env.DB.prepare(
				"SELECT kb_uploads FROM workspace_usage WHERE workspace_id = ? AND day = ?",
			)
				.bind(wsId, day)
				.first<{ kb_uploads: number }>();
			expect(usageRow?.kb_uploads).toBe(0);

			// Failed doc does not consume 1 of the 5 active/indexing doc slots
			const activeSlotRow = await env.DB.prepare(
				"SELECT COUNT(*) AS count FROM kb_documents WHERE workspace_id = ? AND status IN ('active', 'indexing')",
			)
				.bind(wsId)
				.first<{ count: number }>();
			expect(activeSlotRow?.count).toBe(0);
		});

		it("performs LRU eviction of oldest vector-holding workspace and skips 0-vector workspaces", async () => {
			const emptyOldWs = "ws0000000000000000000000b0";
			const oldWs = "ws0000000000000000000000b1";
			const freshWs = "ws0000000000000000000000b2";
			const oldestEmptyActive = new Date(Date.now() - 48 * 3_600_000);
			const oldActive = new Date(Date.now() - 24 * 3_600_000);
			const freshActive = new Date();
			const futureExpires = new Date(Date.now() + 72 * 3_600_000).toISOString();

			await env.DB.batch([
				env.DB.prepare(
					"INSERT INTO workspaces (id, created_at, last_active_at, expires_at) VALUES (?, ?, ?, ?)",
				).bind(
					emptyOldWs,
					oldestEmptyActive.toISOString(),
					oldestEmptyActive.toISOString(),
					futureExpires,
				),
				env.DB.prepare(
					"INSERT INTO workspaces (id, created_at, last_active_at, expires_at) VALUES (?, ?, ?, ?)",
				).bind(oldWs, oldActive.toISOString(), oldActive.toISOString(), futureExpires),
				env.DB.prepare(
					"INSERT INTO workspaces (id, created_at, last_active_at, expires_at) VALUES (?, ?, ?, ?)",
				).bind(freshWs, freshActive.toISOString(), freshActive.toISOString(), futureExpires),
			]);

			// Insert GLOBAL_MAX_ACTIVE_VECTORS active memories on oldWs using a single recursive CTE
			const ts = oldActive.toISOString();
			await env.DB.prepare(
				`WITH RECURSIVE seq(n) AS (
					SELECT 1
					UNION ALL
					SELECT n + 1 FROM seq WHERE n < ?
				)
				INSERT INTO kb_memories (id, workspace_id, kind, content, content_hash, source, supersedes_id, conflict_with_id, status, expires_at, created_at, updated_at, last_used_at)
				SELECT 'lru-m-' || n, ?, 'fact', 'Fact ' || n, 'h-' || n, 'chat', NULL, NULL, 'active', NULL, ?, ?, NULL FROM seq`,
			)
				.bind(GLOBAL_MAX_ACTIVE_VECTORS, oldWs, ts, ts)
				.run();

			expect(await countGlobalActiveVectors(env.DB)).toBe(GLOBAL_MAX_ACTIVE_VECTORS);

			const docsIndex = makeTrackedVectorIndex();
			const memoriesIndex = makeTrackedVectorIndex();
			const reaperEnv: AppEnv = {
				...TEST_ENV,
				KB_DOCS_INDEX: docsIndex as unknown as VectorizeIndex,
				KB_MEMORIES_INDEX: memoriesIndex as unknown as VectorizeIndex,
			};

			const result = await handleScheduledCleanup({} as ScheduledController, reaperEnv);
			expect(result).toEqual({ reapedExpired: 0, reapedLru: 1 });
			expect(memoriesIndex.deleted).toHaveLength(GLOBAL_MAX_ACTIVE_VECTORS);
			expect(await countGlobalActiveVectors(env.DB)).toBe(0);

			// Oldest 0-vector workspace and fresher workspace survived; oldest vector-holding workspace was evicted
			expect(
				await env.DB.prepare("SELECT id FROM workspaces WHERE id = ?").bind(emptyOldWs).first(),
			).not.toBeNull();
			expect(
				await env.DB.prepare("SELECT id FROM workspaces WHERE id = ?").bind(oldWs).first(),
			).toBeNull();
			expect(
				await env.DB.prepare("SELECT id FROM workspaces WHERE id = ?").bind(freshWs).first(),
			).not.toBeNull();

			// Direct purgeWorkspace on empty workspace returns zeroes cleanly
			const purgedFresh = await purgeWorkspace(reaperEnv, freshWs);
			expect(purgedFresh.deletedVectors).toBe(0);
			expect(
				await env.DB.prepare("SELECT id FROM workspaces WHERE id = ?").bind(freshWs).first(),
			).toBeNull();
		});
	});
});
