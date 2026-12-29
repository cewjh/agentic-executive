import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import schemaSql from "../../migrations/0001_initial_schema.sql?raw";
import migration0002Sql from "../../migrations/0002_kb_document_summary.sql?raw";
import migration0003Sql from "../../migrations/0003_task_key_counter.sql?raw";
import migration0004Sql from "../../migrations/0004_workspace_isolation.sql?raw";
import migration0005Sql from "../../migrations/0005_scheduled_automations_and_inbox.sql?raw";
import { DEFAULT_WORKSPACE_ID, EMBEDDING_DIMENSIONS } from "../../src/shared/constants";
import type { AppEnv } from "../../src/worker/env";
import worker from "../../src/worker/index";
import { loadKnowledgeManifest } from "../../src/worker/kb/manifest";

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

async function bootstrapSessionCookie(): Promise<string> {
	const res = await fetchWithEnv("http://localhost/api/session");
	expect(res.status).toBe(200);
	const setCookie = res.headers.get("set-cookie");
	if (!setCookie) throw new Error("Expected Set-Cookie from /api/session");
	return setCookie.split(";")[0] ?? "";
}

import { hybridSearchKnowledge } from "../../src/worker/kb/retrieval";
import {
	createDocumentUpload,
	deleteDocument,
	deleteMemory,
	getDocumentFile,
	listDocuments,
	listMemories,
	resolveMemoryConflict,
	saveMemory,
	undoKbAuditAction,
	type VectorMutator,
} from "../../src/worker/kb/service";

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

function makeFakeVec(seed = 1): number[] {
	return Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i === 0 ? seed : 0));
}

function makeInMemoryVectorIndex(): VectorMutator & { deleted: string[]; upserted: string[] } {
	const store = new Map<string, { values: number[]; metadata?: Record<string, string> }>();
	const deleted: string[] = [];
	const upserted: string[] = [];
	return {
		deleted,
		upserted,
		async upsert(vectors) {
			for (const v of vectors) {
				store.set(v.id, { values: v.values, metadata: v.metadata });
				upserted.push(v.id);
			}
		},
		async deleteByIds(ids) {
			for (const id of ids) {
				store.delete(id);
				deleted.push(id);
			}
		},
		async query(_vec, opts) {
			const matches = [...store.entries()]
				.filter(([, entry]) => {
					if (!opts.filter) return true;
					return Object.entries(opts.filter).every(
						([k, expected]) => entry.metadata?.[k] === expected,
					);
				})
				.slice(0, opts.topK)
				.map(([id]) => ({ id, score: 0.92 }));
			return { matches };
		},
	};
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

describe("Knowledge Hub R2, FTS5, conflict & zero-zombie lifecycle", () => {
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
			env.DB.prepare("DELETE FROM workspace_plugins"),
			env.DB.prepare("DELETE FROM workspace_usage"),
			env.DB.prepare("DELETE FROM workspaces"),
		]);
	});

	it("rejects .pptx uploads cleanly via POST /api/kb/documents", async () => {
		const cookie = await bootstrapSessionCookie();
		const form = new FormData();
		form.append(
			"file",
			new File(["slides"], "deck.pptx", { type: "application/vnd.ms-powerpoint" }),
		);
		const res = await fetchWithEnv("http://localhost/api/kb/documents", {
			method: "POST",
			headers: { Cookie: cookie },
			body: form,
		});
		expect(res.status).toBe(400);
		const body = (await res.json()) as { ok: false; error: string };
		expect(body.error).toBe("KB_UNSUPPORTED_FORMAT");
	});

	it("stores raw bytes in R2, deletes doc with FTS5 cleanup + deleteByIds, and restores via undo", async () => {
		const docsIndex = makeInMemoryVectorIndex();
		const memoriesIndex = makeInMemoryVectorIndex();
		const ai = makeFakeAi();
		const workflow = { create: vi.fn(async () => ({ id: "wf-1" })) };

		const upload = await createDocumentUpload(
			{
				db: env.DB,
				bucket: env.KB_BUCKET,
				ai,
				docsIndex,
				memoriesIndex,
				workflow,
			},
			{
				filename: "policy.md",
				mimeType: "text/markdown",
				bytes: new TextEncoder().encode("# Security Policy\nAlways use scoped JWT tokens.").buffer,
				title: "Security Policy",
				locale: "en",
			},
		);
		expect(upload.document.status).toBe("indexing");
		expect(workflow.create).toHaveBeenCalledTimes(1);

		const storedFile = await getDocumentFile(
			{ db: env.DB, bucket: env.KB_BUCKET },
			upload.document.id,
		);
		expect(storedFile).not.toBeNull();
		expect(await storedFile?.object.text()).toContain("scoped JWT tokens");

		// Simulate workflow finalizing active chunk + FTS5 + Vectorize
		const chunkId = `${upload.document.id}:0`;
		const ts = new Date().toISOString();
		await env.DB.batch([
			env.DB.prepare(
				"UPDATE kb_documents SET status = 'active', chunk_count = 1 WHERE id = ?",
			).bind(upload.document.id),
			env.DB.prepare(
				"INSERT INTO kb_document_chunks (id, workspace_id, document_id, chunk_index, content, heading, token_estimate, status, created_at) VALUES (?, ?, ?, 0, ?, 'Security Policy', 10, 'active', ?)",
			).bind(
				chunkId,
				DEFAULT_WORKSPACE_ID,
				upload.document.id,
				"Always use scoped JWT tokens.",
				ts,
			),
			env.DB.prepare(
				"INSERT INTO kb_document_chunks_fts_v2 (chunk_id, workspace_id, content, heading) VALUES (?, ?, ?, ?)",
			).bind(chunkId, DEFAULT_WORKSPACE_ID, "Always use scoped JWT tokens.", "Security Policy"),
		]);
		await docsIndex.upsert([
			{ id: chunkId, values: makeFakeVec(1), metadata: { workspace_id: DEFAULT_WORKSPACE_ID } },
		]);

		// Search finds it before delete
		const before = await hybridSearchKnowledge(
			{ db: env.DB, ai, docsIndex, memoriesIndex },
			{ query: "JWT tokens" },
		);
		expect(before.docs.map((d) => d.chunkId)).toContain(chunkId);

		// Delete doc -> tombstone + FTS5 cleanup + deleteByIds
		const del = await deleteDocument({ db: env.DB, docsIndex }, upload.document.id);
		expect(del.deletedChunkCount).toBe(1);
		expect(docsIndex.deleted).toContain(chunkId);

		// Even if Vectorize still returns stale zombie ID, D1 hydration filters it out (0ms consistency!)
		await docsIndex.upsert([
			{ id: chunkId, values: makeFakeVec(1), metadata: { workspace_id: DEFAULT_WORKSPACE_ID } },
		]);
		const afterDelete = await hybridSearchKnowledge(
			{ db: env.DB, ai, docsIndex, memoriesIndex },
			{ query: "JWT tokens" },
		);
		expect(afterDelete.docs).toHaveLength(0);

		// Undo restores D1 + FTS5 + Vectorize
		await undoKbAuditAction({ db: env.DB, ai, docsIndex, memoriesIndex }, del.auditId);
		const docs = await listDocuments(env.DB);
		expect(docs.some((d) => d.id === upload.document.id && d.status === "active")).toBe(true);
		const afterUndo = await hybridSearchKnowledge(
			{ db: env.DB, ai, docsIndex, memoriesIndex },
			{ query: "JWT tokens" },
		);
		expect(afterUndo.docs.map((d) => d.chunkId)).toContain(chunkId);
	});

	it("handles memory ADD, NOOP, CONFLICT, replace_old resolution, delete, and undo", async () => {
		const memoriesIndex = makeInMemoryVectorIndex();
		const docsIndex = makeInMemoryVectorIndex();
		const ai = makeFakeAi();

		const added = await saveMemory(
			{ db: env.DB, ai, memoriesIndex },
			{ kind: "rule", content: "Deploy freeze starts on December 20", source: "chat" },
		);
		expect(added.outcome).toBe("ADD");
		expect(memoriesIndex.upserted).toContain(added.memory.id);

		const noop = await saveMemory(
			{ db: env.DB, ai, memoriesIndex },
			{ kind: "rule", content: "  deploy freeze starts on december 20  ", source: "chat" },
		);
		expect(noop.outcome).toBe("NOOP");
		expect(noop.memory.id).toBe(added.memory.id);

		// Contradictory memory triggers CONFLICT -> pending_conflict (NOT indexed until resolved)
		const conflicted = await saveMemory(
			{
				db: env.DB,
				ai,
				memoriesIndex,
				reconciler: async () => ({
					outcome: "CONFLICT",
					targetId: added.memory.id,
					reason: "date_conflict",
				}),
			},
			{ kind: "rule", content: "Deploy freeze starts on December 24", source: "inspector" },
		);
		expect(conflicted.outcome).toBe("CONFLICT");
		expect(conflicted.memory.status).toBe("pending_conflict");
		expect(memoriesIndex.upserted).not.toContain(conflicted.memory.id);

		// Resolve with replace_old -> old superseded + deleted from Vectorize, new active
		const resolved = await resolveMemoryConflict(
			{ db: env.DB, ai, memoriesIndex },
			conflicted.memory.id,
			"replace_old",
		);
		expect(resolved.memory.status).toBe("active");
		expect(memoriesIndex.deleted).toContain(added.memory.id);
		expect(memoriesIndex.upserted).toContain(conflicted.memory.id);

		const del = await deleteMemory({ db: env.DB, memoriesIndex }, conflicted.memory.id);
		expect(del.memory.status).toBe("deleted");
		expect(await listMemories(env.DB, { status: "active" })).toHaveLength(0);

		await undoKbAuditAction({ db: env.DB, ai, docsIndex, memoriesIndex }, del.auditId);
		const restored = await listMemories(env.DB, { status: "active" });
		expect(restored.some((m) => m.id === conflicted.memory.id)).toBe(true);
	});

	it("loads zero-zombie KB manifest and exposes document summary via listDocuments", async () => {
		const ts = "2026-12-20T12:00:00.000Z";
		const insertDoc = (
			id: string,
			title: string,
			summary: string | null,
			status: string,
			updatedAt: string,
		) =>
			env.DB.prepare(
				`INSERT INTO kb_documents (id, doc_family_id, version_ordinal, title, summary, filename, mime_type, size_bytes, r2_key, content_hash, chunk_count, workflow_id, status, error_code, created_at, updated_at)
				 VALUES (?, ?, 1, ?, ?, ?, 'text/markdown', 100, ?, ?, 1, NULL, ?, NULL, ?, ?)`,
			).bind(
				id,
				id,
				title,
				summary,
				`${id}.md`,
				`kb/${id}/${id}.md`,
				`h-${id}`,
				status,
				ts,
				updatedAt,
			);

		const insertMem = (id: string, kind: string, content: string, status: string) =>
			env.DB.prepare(
				`INSERT INTO kb_memories (id, kind, content, content_hash, source, supersedes_id, conflict_with_id, status, expires_at, created_at, updated_at, last_used_at)
				 VALUES (?, ?, ?, ?, 'chat', NULL, NULL, ?, NULL, ?, ?, NULL)`,
			).bind(id, kind, content, `mh-${id}`, status, ts, ts);

		await env.DB.batch([
			insertDoc(
				"d-active-sum",
				"Deployment Guide",
				"Covers zero-downtime D1 migrations and Workers rollouts.",
				"active",
				"2026-12-20T12:02:00.000Z",
			),
			insertDoc("d-active-null", "Legacy Notes", null, "active", "2026-12-20T12:01:00.000Z"),
			insertDoc("d-deleted", "Deleted Doc", "Should not leak.", "deleted", ts),
			insertDoc("d-superseded", "Old Doc", "Should not leak.", "superseded", ts),
			insertDoc("d-indexing", "Indexing Doc", "Should not leak.", "indexing", ts),
			insertDoc("d-failed", "Failed Doc", "Should not leak.", "failed", ts),
			insertMem("m-rule", "rule", "Always cite exact task keys.", "active"),
			insertMem("m-pref", "preference", "Respond in concise bullet points.", "active"),
			insertMem("m-fact", "fact", "Q4 launch target is January 15.", "active"),
			insertMem("m-deleted", "rule", "Deleted rule must not appear.", "deleted"),
			insertMem("m-conflict", "rule", "Pending conflict rule must not appear.", "pending_conflict"),
			insertMem("m-superseded", "preference", "Old pref must not appear.", "superseded"),
		]);

		const manifest = await loadKnowledgeManifest(env.DB);
		expect(manifest.totalActiveDocuments).toBe(2);
		expect(manifest.documents.map((d) => d.id)).toEqual(["d-active-sum", "d-active-null"]);
		expect(manifest.documents[0]?.summary).toBe(
			"Covers zero-downtime D1 migrations and Workers rollouts.",
		);
		expect(manifest.documents[1]?.summary).toBeNull();

		expect(manifest.totalActiveMemories).toBe(3);
		expect(manifest.coreMemories).toHaveLength(2);
		expect(manifest.coreMemories.map((m) => m.id).sort()).toEqual(["m-pref", "m-rule"]);

		const docs = await listDocuments(env.DB, { status: "active" });
		expect(docs.find((d) => d.id === "d-active-sum")?.summary).toBe(
			"Covers zero-downtime D1 migrations and Workers rollouts.",
		);
		expect(docs.find((d) => d.id === "d-active-null")?.summary).toBeNull();
	});
});
