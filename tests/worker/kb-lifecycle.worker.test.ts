import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import schemaSql from "../../migrations/0001_initial_schema.sql?raw";
import migration0002Sql from "../../migrations/0002_kb_document_summary.sql?raw";
import { EMBEDDING_DIMENSIONS } from "../../src/shared/constants";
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
	const store = new Map<string, number[]>();
	const deleted: string[] = [];
	const upserted: string[] = [];
	return {
		deleted,
		upserted,
		async upsert(vectors) {
			for (const v of vectors) {
				store.set(v.id, v.values);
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
			const matches = [...store.keys()].slice(0, opts.topK).map((id) => ({ id, score: 0.92 }));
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
	});

	beforeEach(async () => {
		await env.DB.batch([
			env.DB.prepare("DELETE FROM audit_actions"),
			env.DB.prepare("DELETE FROM kb_memories_fts"),
			env.DB.prepare("DELETE FROM kb_memories"),
			env.DB.prepare("DELETE FROM kb_document_chunks_fts"),
			env.DB.prepare("DELETE FROM kb_document_chunks"),
			env.DB.prepare("DELETE FROM kb_documents"),
		]);
	});

	it("rejects .pptx uploads cleanly via POST /api/kb/documents", async () => {
		const form = new FormData();
		form.append(
			"file",
			new File(["slides"], "deck.pptx", { type: "application/vnd.ms-powerpoint" }),
		);
		const res = await exports.default.fetch("http://localhost/api/kb/documents", {
			method: "POST",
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
				"INSERT INTO kb_document_chunks (id, document_id, chunk_index, content, heading, token_estimate, status, created_at) VALUES (?, ?, 0, ?, 'Security Policy', 10, 'active', ?)",
			).bind(chunkId, upload.document.id, "Always use scoped JWT tokens.", ts),
			env.DB.prepare(
				"INSERT INTO kb_document_chunks_fts (chunk_id, content, heading) VALUES (?, ?, ?)",
			).bind(chunkId, "Always use scoped JWT tokens.", "Security Policy"),
		]);
		await docsIndex.upsert([{ id: chunkId, values: makeFakeVec(1) }]);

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
		await docsIndex.upsert([{ id: chunkId, values: makeFakeVec(1) }]);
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
});
