import {
	DEFAULT_WORKSPACE_ID,
	GLOBAL_MAX_ACTIVE_VECTORS,
	MAX_DAILY_KB_UPLOADS,
	MAX_KB_RICH_BYTES,
	MAX_KB_TEXT_PDF_BYTES,
	MAX_WORKSPACE_KB_DOCS,
	MAX_WORKSPACE_KB_MEMORIES,
	SUPPORTED_KB_RICH_EXTENSIONS,
	SUPPORTED_KB_TEXT_EXTENSIONS,
	UNSUPPORTED_KB_EXTENSIONS,
} from "../../shared/constants";
import type {
	KbDocument,
	KbDocumentChunk,
	KbDocumentStatus,
	KbMemory,
	KbMemoryKind,
	KbMemoryStatus,
	KbUploadResponse,
	MemorySaveResponse,
	UndoResponse,
} from "../../shared/types";
import { countGlobalActiveVectors, refundKbUpload, reserveKbUpload } from "../db/queries";
import type { AppEnv } from "../env";
import {
	createLlmMemoryReconciler,
	detectMemoryConflict,
	type MemoryReconciler,
	normalizeMemoryContent,
	sha256Hex,
} from "./conflicts";
import { type EmbeddingRunner, embedDocumentChunks, embedMemoryText } from "./embeddings";
import type { VectorQueryRunner } from "./retrieval";

export class KbServiceError extends Error {
	constructor(
		public readonly status: 400 | 404 | 409 | 429 | 500 | 503,
		public readonly code: string,
	) {
		super(code);
	}
}

export interface VectorMutator extends VectorQueryRunner {
	upsert(
		vectors: Array<{ id: string; values: number[]; metadata?: Record<string, string> }>,
	): Promise<unknown>;
	deleteByIds(ids: string[]): Promise<unknown>;
}

export interface KbServiceDeps {
	db: D1Database;
	bucket: R2Bucket;
	ai: EmbeddingRunner;
	docsIndex: VectorMutator;
	memoriesIndex: VectorMutator;
	workflow?: {
		create(options: {
			id?: string;
			params?: {
				documentId: string;
				workspaceId: string;
				r2Key: string;
				filename: string;
				mimeType: string;
				title: string;
				locale: "en" | "tr";
			};
		}): Promise<{ id: string }>;
	};
	reconciler?: MemoryReconciler;
}

export function createKbServiceDeps(env: AppEnv): KbServiceDeps {
	return {
		db: env.DB,
		bucket: env.KB_BUCKET,
		ai: env.AI,
		docsIndex: env.KB_DOCS_INDEX,
		memoriesIndex: env.KB_MEMORIES_INDEX,
		workflow: env.KB_INGEST_WORKFLOW,
		reconciler: createLlmMemoryReconciler(env),
	};
}

const DELETE_BATCH_SIZE = 1000;

export async function deleteByIdsBatched(
	index: Pick<VectorMutator, "deleteByIds">,
	ids: readonly string[],
): Promise<void> {
	if (ids.length === 0) return;
	for (let i = 0; i < ids.length; i += DELETE_BATCH_SIZE) {
		const slice = ids.slice(i, i + DELETE_BATCH_SIZE);
		await index.deleteByIds([...slice]);
	}
}

function getFileExtension(filename: string): string {
	const clean = filename.trim().toLocaleLowerCase("en-US");
	const dot = clean.lastIndexOf(".");
	return dot >= 0 ? clean.slice(dot) : "";
}

export function isPlainTextExtension(filename: string): boolean {
	const ext = getFileExtension(filename);
	return (SUPPORTED_KB_TEXT_EXTENSIONS as readonly string[]).includes(ext);
}

export function validateUploadFile(filename: string, sizeBytes: number): { extension: string } {
	const ext = getFileExtension(filename);
	if (!ext || (UNSUPPORTED_KB_EXTENSIONS as readonly string[]).includes(ext)) {
		throw new KbServiceError(400, "KB_UNSUPPORTED_FORMAT");
	}
	const isText = (SUPPORTED_KB_TEXT_EXTENSIONS as readonly string[]).includes(ext);
	const isRich = (SUPPORTED_KB_RICH_EXTENSIONS as readonly string[]).includes(ext);
	if (!isText && !isRich) {
		throw new KbServiceError(400, "KB_UNSUPPORTED_FORMAT");
	}
	const maxBytes = isText || ext === ".pdf" ? MAX_KB_TEXT_PDF_BYTES : MAX_KB_RICH_BYTES;
	if (sizeBytes <= 0) {
		throw new KbServiceError(400, "KB_EMPTY_FILE");
	}
	if (sizeBytes > maxBytes) {
		throw new KbServiceError(400, "KB_FILE_TOO_LARGE");
	}
	return { extension: ext };
}

interface KbDocumentRow {
	id: string;
	doc_family_id: string;
	version_ordinal: number;
	title: string;
	summary: string | null;
	filename: string;
	mime_type: string;
	size_bytes: number;
	r2_key: string;
	content_hash: string;
	chunk_count: number;
	workflow_id: string | null;
	status: KbDocumentStatus;
	error_code: string | null;
	created_at: string;
	updated_at: string;
}

interface KbChunkRow {
	id: string;
	document_id: string;
	chunk_index: number;
	content: string;
	heading: string | null;
	token_estimate: number;
	status: "active" | "superseded" | "deleted";
	created_at: string;
}

interface KbMemoryRow {
	id: string;
	kind: KbMemoryKind;
	content: string;
	content_hash: string;
	source: string;
	supersedes_id: string | null;
	conflict_with_id: string | null;
	status: KbMemoryStatus;
	expires_at: string | null;
	created_at: string;
	updated_at: string;
	last_used_at: string | null;
}

function mapDocument(row: KbDocumentRow): KbDocument {
	return {
		id: row.id,
		docFamilyId: row.doc_family_id,
		versionOrdinal: row.version_ordinal,
		title: row.title,
		summary: row.summary ?? null,
		filename: row.filename,
		mimeType: row.mime_type,
		sizeBytes: row.size_bytes,
		r2Key: row.r2_key,
		contentHash: row.content_hash,
		chunkCount: row.chunk_count,
		workflowId: row.workflow_id,
		status: row.status,
		errorCode: row.error_code,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

function mapChunk(row: KbChunkRow): KbDocumentChunk {
	return {
		id: row.id,
		documentId: row.document_id,
		chunkIndex: row.chunk_index,
		content: row.content,
		heading: row.heading,
		tokenEstimate: row.token_estimate,
		status: row.status,
		createdAt: row.created_at,
	};
}

function mapMemory(row: KbMemoryRow): KbMemory {
	return {
		id: row.id,
		kind: row.kind,
		content: row.content,
		contentHash: row.content_hash,
		source: row.source,
		supersedesId: row.supersedes_id,
		conflictWithId: row.conflict_with_id,
		status: row.status,
		expiresAt: row.expires_at,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		lastUsedAt: row.last_used_at,
	};
}

function makeId(prefix: string): string {
	return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

async function sha256BytesHex(bytes: ArrayBuffer): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	const view = new Uint8Array(digest);
	let hex = "";
	for (const b of view) {
		hex += b.toString(16).padStart(2, "0");
	}
	return hex;
}

export async function listDocuments(
	db: D1Database,
	filters: { status?: KbDocumentStatus; q?: string } = {},
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<KbDocument[]> {
	const clauses: string[] = ["workspace_id = ?"];
	const params: string[] = [workspaceId];
	if (filters.status) {
		clauses.push("status = ?");
		params.push(filters.status);
	} else {
		clauses.push("status != 'deleted'");
	}
	const where = `WHERE ${clauses.join(" AND ")}`;
	const res = await db
		.prepare(
			`SELECT id, doc_family_id, version_ordinal, title, summary, filename, mime_type, size_bytes, r2_key, content_hash, chunk_count, workflow_id, status, error_code, created_at, updated_at
			 FROM kb_documents
			 ${where}
			 ORDER BY updated_at DESC
			 LIMIT 200`,
		)
		.bind(...params)
		.all<KbDocumentRow>();

	let docs = res.results.map(mapDocument);
	if (filters.q?.trim()) {
		const needle = filters.q.trim().toLocaleLowerCase("tr-TR");
		docs = docs.filter((d) =>
			`${d.title} ${d.filename}`.toLocaleLowerCase("tr-TR").includes(needle),
		);
	}
	return docs;
}

export async function getDocumentWithChunks(
	db: D1Database,
	documentId: string,
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<{ document: KbDocument; chunks: KbDocumentChunk[] } | null> {
	const docRow = await db
		.prepare(
			`SELECT id, doc_family_id, version_ordinal, title, summary, filename, mime_type, size_bytes, r2_key, content_hash, chunk_count, workflow_id, status, error_code, created_at, updated_at
			 FROM kb_documents WHERE id = ? AND workspace_id = ?`,
		)
		.bind(documentId, workspaceId)
		.first<KbDocumentRow>();
	if (!docRow) return null;

	const chunkRes = await db
		.prepare(
			`SELECT id, document_id, chunk_index, content, heading, token_estimate, status, created_at
			 FROM kb_document_chunks WHERE document_id = ? AND workspace_id = ? ORDER BY chunk_index ASC LIMIT 500`,
		)
		.bind(documentId, workspaceId)
		.all<KbChunkRow>();

	return {
		document: mapDocument(docRow),
		chunks: chunkRes.results.map(mapChunk),
	};
}

export async function getDocumentFile(
	deps: Pick<KbServiceDeps, "db" | "bucket">,
	documentId: string,
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<{ document: KbDocument; object: R2ObjectBody } | null> {
	const row = await deps.db
		.prepare(
			`SELECT id, doc_family_id, version_ordinal, title, summary, filename, mime_type, size_bytes, r2_key, content_hash, chunk_count, workflow_id, status, error_code, created_at, updated_at
			 FROM kb_documents WHERE id = ? AND workspace_id = ?`,
		)
		.bind(documentId, workspaceId)
		.first<KbDocumentRow>();
	if (!row || row.status === "deleted") return null;

	const object = await deps.bucket.get(row.r2_key);
	if (!object) return null;
	return { document: mapDocument(row), object };
}

export async function createDocumentUpload(
	deps: KbServiceDeps,
	input: {
		filename: string;
		mimeType: string;
		bytes: ArrayBuffer;
		title?: string;
		docFamilyId?: string;
		locale: "en" | "tr";
		workspaceId?: string;
	},
	now: Date = new Date(),
): Promise<KbUploadResponse> {
	const workspaceId = input.workspaceId ?? DEFAULT_WORKSPACE_ID;
	const safeName = input.filename.replace(/[^\p{L}\p{N}._ -]+/gu, "_").trim() || "document";
	validateUploadFile(safeName, input.bytes.byteLength);

	const contentHash = await sha256BytesHex(input.bytes);
	const dup = await deps.db
		.prepare(
			`SELECT id, doc_family_id, version_ordinal, title, summary, filename, mime_type, size_bytes, r2_key, content_hash, chunk_count, workflow_id, status, error_code, created_at, updated_at
			 FROM kb_documents WHERE workspace_id = ? AND content_hash = ? AND status IN ('active', 'indexing') LIMIT 1`,
		)
		.bind(workspaceId, contentHash)
		.first<KbDocumentRow>();

	if (dup) {
		const doc = mapDocument(dup);
		return {
			document: doc,
			workflowId: doc.workflowId ?? "",
			duplicate: true,
		};
	}

	const globalVectors = await countGlobalActiveVectors(deps.db);
	if (globalVectors >= GLOBAL_MAX_ACTIVE_VECTORS) {
		throw new KbServiceError(503, "DEMO_CAPACITY_REACHED");
	}

	const docCountRow = await deps.db
		.prepare(
			"SELECT COUNT(*) AS count FROM kb_documents WHERE workspace_id = ? AND status IN ('active', 'indexing')",
		)
		.bind(workspaceId)
		.first<{ count: number }>();
	if ((docCountRow?.count ?? 0) >= MAX_WORKSPACE_KB_DOCS) {
		throw new KbServiceError(409, "WORKSPACE_DOC_LIMIT_REACHED");
	}

	const reservation = await reserveKbUpload(deps.db, workspaceId, MAX_DAILY_KB_UPLOADS, now);
	if (!reservation.allowed) {
		throw new KbServiceError(429, "DAILY_UPLOAD_QUOTA_EXCEEDED");
	}

	const ts = now.toISOString();
	const documentId = makeId("doc");
	const docFamilyId = input.docFamilyId?.trim() || documentId;
	const title = input.title?.trim() || safeName.replace(/\.[^.]+$/, "");
	const r2Key = `workspaces/${workspaceId}/kb-docs/${documentId}/${safeName}`;
	const workflowId = `kb-ingest-${documentId}`;
	let versionOrdinal = 1;
	let uploadedR2 = false;
	let insertedDocRow = false;

	try {
		// Determine versionOrdinal only; old active versions stay live until finalize-document succeeds
		if (input.docFamilyId?.trim()) {
			const prevDocs = await deps.db
				.prepare(
					"SELECT version_ordinal FROM kb_documents WHERE workspace_id = ? AND doc_family_id = ? AND status = 'active' LIMIT 20",
				)
				.bind(workspaceId, docFamilyId)
				.all<{ version_ordinal: number }>();

			if (prevDocs.results.length > 0) {
				versionOrdinal = Math.max(...prevDocs.results.map((d) => d.version_ordinal)) + 1;
			}
		}

		// Store raw binary exclusively in R2 (Invariant #4)
		await deps.bucket.put(r2Key, input.bytes, {
			httpMetadata: { contentType: input.mimeType || "application/octet-stream" },
		});
		uploadedR2 = true;

		await deps.db
			.prepare(
				`INSERT INTO kb_documents (id, workspace_id, doc_family_id, version_ordinal, title, filename, mime_type, size_bytes, r2_key, content_hash, chunk_count, workflow_id, status, error_code, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'indexing', NULL, ?, ?)`,
			)
			.bind(
				documentId,
				workspaceId,
				docFamilyId,
				versionOrdinal,
				title,
				safeName,
				input.mimeType || "application/octet-stream",
				input.bytes.byteLength,
				r2Key,
				contentHash,
				workflowId,
				ts,
				ts,
			)
			.run();
		insertedDocRow = true;

		if (deps.workflow) {
			await deps.workflow.create({
				id: workflowId,
				params: {
					documentId,
					workspaceId,
					r2Key,
					filename: safeName,
					mimeType: input.mimeType || "application/octet-stream",
					title,
					locale: input.locale,
				},
			});
		}
	} catch (err) {
		if (insertedDocRow) {
			await deps.db
				.prepare(
					"UPDATE kb_documents SET status = 'failed', error_code = 'KB_WORKFLOW_START_FAILED', updated_at = ? WHERE id = ? AND workspace_id = ?",
				)
				.bind(new Date().toISOString(), documentId, workspaceId)
				.run()
				.catch(() => undefined);
		}
		if (uploadedR2) {
			await deps.bucket.delete(r2Key).catch(() => undefined);
		}
		await refundKbUpload(deps.db, workspaceId, now).catch(() => undefined);
		throw err;
	}

	const document: KbDocument = {
		id: documentId,
		docFamilyId,
		versionOrdinal,
		title,
		summary: null,
		filename: safeName,
		mimeType: input.mimeType || "application/octet-stream",
		sizeBytes: input.bytes.byteLength,
		r2Key,
		contentHash,
		chunkCount: 0,
		workflowId,
		status: "indexing",
		errorCode: null,
		createdAt: ts,
		updatedAt: ts,
	};

	return { document, workflowId };
}

export async function deleteDocument(
	deps: Pick<KbServiceDeps, "db" | "docsIndex">,
	documentId: string,
	now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<{ document: KbDocument; auditId: string; deletedChunkCount: number }> {
	const existing = await deps.db
		.prepare(
			`SELECT id, doc_family_id, version_ordinal, title, summary, filename, mime_type, size_bytes, r2_key, content_hash, chunk_count, workflow_id, status, error_code, created_at, updated_at
			 FROM kb_documents WHERE id = ? AND workspace_id = ?`,
		)
		.bind(documentId, workspaceId)
		.first<KbDocumentRow>();

	if (!existing || existing.status === "deleted") {
		throw new KbServiceError(404, "kb_document_not_found");
	}

	const chunksRes = await deps.db
		.prepare(
			"SELECT id FROM kb_document_chunks WHERE document_id = ? AND workspace_id = ? LIMIT 1000",
		)
		.bind(documentId, workspaceId)
		.all<{ id: string }>();
	const chunkIds = chunksRes.results.map((r) => r.id);

	const ts = now.toISOString();
	const auditId = makeId("aud");
	const prev = mapDocument(existing);
	const stmts: D1PreparedStatement[] = [
		deps.db
			.prepare(
				"UPDATE kb_documents SET status = 'deleted', updated_at = ? WHERE id = ? AND workspace_id = ?",
			)
			.bind(ts, documentId, workspaceId),
		deps.db
			.prepare(
				"UPDATE kb_document_chunks SET status = 'deleted' WHERE document_id = ? AND workspace_id = ?",
			)
			.bind(documentId, workspaceId),
	];
	for (const cid of chunkIds) {
		stmts.push(
			deps.db
				.prepare("DELETE FROM kb_document_chunks_fts_v2 WHERE chunk_id = ? AND workspace_id = ?")
				.bind(cid, workspaceId),
		);
	}
	stmts.push(
		deps.db
			.prepare(
				`INSERT INTO audit_actions (id, workspace_id, entity_type, entity_id, action, previous_state_json, new_state_json, undone_at, summary_code, summary_params_json, created_at)
				 VALUES (?, ?, 'kb_document', ?, 'kb_document_delete', ?, ?, NULL, 'kb_doc_deleted_toast', ?, ?)`,
			)
			.bind(
				auditId,
				workspaceId,
				documentId,
				JSON.stringify({ previousStatus: prev.status, title: prev.title }),
				JSON.stringify({ status: "deleted" }),
				JSON.stringify({ title: prev.title }),
				ts,
			),
	);

	// D1 authority tombstone + FTS5 v2 cleanup first, then physical Vectorize delete (Invariant #2)
	await deps.db.batch(stmts);
	await deleteByIdsBatched(deps.docsIndex, chunkIds);

	return {
		document: { ...prev, status: "deleted", updatedAt: ts },
		auditId,
		deletedChunkCount: chunkIds.length,
	};
}

export async function listMemories(
	db: D1Database,
	filters: { status?: KbMemoryStatus; kind?: KbMemoryKind; q?: string } = {},
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<KbMemory[]> {
	const clauses: string[] = ["workspace_id = ?"];
	const params: string[] = [workspaceId];
	if (filters.status) {
		clauses.push("status = ?");
		params.push(filters.status);
	} else {
		clauses.push("status != 'deleted'");
	}
	if (filters.kind) {
		clauses.push("kind = ?");
		params.push(filters.kind);
	}

	const res = await db
		.prepare(
			`SELECT id, kind, content, content_hash, source, supersedes_id, conflict_with_id, status, expires_at, created_at, updated_at, last_used_at
			 FROM kb_memories
			 WHERE ${clauses.join(" AND ")}
			 ORDER BY CASE status WHEN 'pending_conflict' THEN 0 WHEN 'active' THEN 1 ELSE 2 END ASC,
			          updated_at DESC
			 LIMIT 200`,
		)
		.bind(...params)
		.all<KbMemoryRow>();

	let items = res.results.map(mapMemory);
	if (filters.q?.trim()) {
		const needle = filters.q.trim().toLocaleLowerCase("tr-TR");
		items = items.filter((m) => m.content.toLocaleLowerCase("tr-TR").includes(needle));
	}
	return items;
}

export async function getMemoryById(
	db: D1Database,
	id: string,
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<KbMemory | null> {
	const row = await db
		.prepare(
			`SELECT id, kind, content, content_hash, source, supersedes_id, conflict_with_id, status, expires_at, created_at, updated_at, last_used_at
			 FROM kb_memories WHERE id = ? AND workspace_id = ?`,
		)
		.bind(id, workspaceId)
		.first<KbMemoryRow>();
	return row ? mapMemory(row) : null;
}

export async function saveMemory(
	deps: Pick<KbServiceDeps, "db" | "ai" | "memoriesIndex" | "reconciler">,
	input: {
		kind: KbMemoryKind;
		content: string;
		source: string;
		expiresAt?: string | null;
		workspaceId?: string;
	},
	now: Date = new Date(),
): Promise<MemorySaveResponse> {
	const workspaceId = input.workspaceId ?? DEFAULT_WORKSPACE_ID;

	// Run the $0 exact-hash NOOP lookup BEFORE capacity caps, embedding, or LLM reconciliation.
	const normalized = normalizeMemoryContent(input.content);
	const contentHash = await sha256Hex(normalized);
	const exactMatch = await deps.db
		.prepare(
			"SELECT id FROM kb_memories WHERE workspace_id = ? AND content_hash = ? AND status = 'active' LIMIT 1",
		)
		.bind(workspaceId, contentHash)
		.first<{ id: string }>();
	if (exactMatch) {
		const existing = await getMemoryById(deps.db, exactMatch.id, workspaceId);
		if (existing) {
			return { outcome: "NOOP", memory: existing };
		}
	}

	const globalVectors = await countGlobalActiveVectors(deps.db);
	if (globalVectors >= GLOBAL_MAX_ACTIVE_VECTORS) {
		throw new KbServiceError(503, "DEMO_CAPACITY_REACHED");
	}

	const memCountRow = await deps.db
		.prepare(
			"SELECT COUNT(*) AS count FROM kb_memories WHERE workspace_id = ? AND status IN ('active', 'pending_conflict')",
		)
		.bind(workspaceId)
		.first<{ count: number }>();
	if ((memCountRow?.count ?? 0) >= MAX_WORKSPACE_KB_MEMORIES) {
		throw new KbServiceError(409, "WORKSPACE_MEMORY_LIMIT_REACHED");
	}

	const reconciler: MemoryReconciler =
		deps.reconciler ??
		(async (_c, _k, candidates) => ({
			outcome: "CONFLICT",
			targetId: candidates[0]?.id ?? null,
			reason: "default_safe_conflict",
		}));

	const pipeline = await detectMemoryConflict(
		{
			db: deps.db,
			ai: deps.ai,
			memoriesIndex: deps.memoriesIndex,
			reconciler,
		},
		{ content: input.content, kind: input.kind, workspaceId },
	);

	const ts = now.toISOString();

	if (pipeline.outcome === "NOOP" && pipeline.existingMemoryId) {
		const existing = await getMemoryById(deps.db, pipeline.existingMemoryId, workspaceId);
		if (existing) {
			return { outcome: "NOOP", memory: existing };
		}
	}

	const id = makeId("mem");
	const auditId = makeId("aud");

	if (pipeline.outcome === "CONFLICT") {
		const memory: KbMemory = {
			id,
			kind: input.kind,
			content: input.content,
			contentHash: pipeline.contentHash,
			source: input.source,
			supersedesId: null,
			conflictWithId: pipeline.targetId,
			status: "pending_conflict",
			expiresAt: input.expiresAt ?? null,
			createdAt: ts,
			updatedAt: ts,
			lastUsedAt: null,
		};

		// Pending conflicts are NOT indexed into FTS5 v2 or Vectorize until resolved (Invariant #3)
		await deps.db
			.prepare(
				`INSERT INTO kb_memories (id, workspace_id, kind, content, content_hash, source, supersedes_id, conflict_with_id, status, expires_at, created_at, updated_at, last_used_at)
				 VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 'pending_conflict', ?, ?, ?, NULL)`,
			)
			.bind(
				memory.id,
				workspaceId,
				memory.kind,
				memory.content,
				memory.contentHash,
				memory.source,
				memory.conflictWithId,
				memory.expiresAt,
				ts,
				ts,
			)
			.run();

		const conflictCandidates: KbMemory[] = [];
		for (const cand of pipeline.candidates.slice(0, 3)) {
			const row = await getMemoryById(deps.db, cand.id, workspaceId);
			if (row) conflictCandidates.push(row);
		}
		return { outcome: "CONFLICT", memory, conflictCandidates };
	}

	// ADD or unambiguous SUPERSEDE
	const supersedesId = pipeline.outcome === "SUPERSEDE" ? pipeline.targetId : null;
	const memory: KbMemory = {
		id,
		kind: input.kind,
		content: input.content,
		contentHash: pipeline.contentHash,
		source: input.source,
		supersedesId,
		conflictWithId: null,
		status: "active",
		expiresAt: input.expiresAt ?? null,
		createdAt: ts,
		updatedAt: ts,
		lastUsedAt: null,
	};

	const stmts: D1PreparedStatement[] = [
		deps.db
			.prepare(
				`INSERT INTO kb_memories (id, workspace_id, kind, content, content_hash, source, supersedes_id, conflict_with_id, status, expires_at, created_at, updated_at, last_used_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'active', ?, ?, ?, NULL)`,
			)
			.bind(
				memory.id,
				workspaceId,
				memory.kind,
				memory.content,
				memory.contentHash,
				memory.source,
				memory.supersedesId,
				memory.expiresAt,
				ts,
				ts,
			),
		deps.db
			.prepare("INSERT INTO kb_memories_fts_v2 (memory_id, workspace_id, content) VALUES (?, ?, ?)")
			.bind(memory.id, workspaceId, memory.content),
	];

	if (supersedesId) {
		stmts.push(
			deps.db
				.prepare(
					"UPDATE kb_memories SET status = 'superseded', updated_at = ? WHERE id = ? AND workspace_id = ?",
				)
				.bind(ts, supersedesId, workspaceId),
			deps.db
				.prepare("DELETE FROM kb_memories_fts_v2 WHERE memory_id = ? AND workspace_id = ?")
				.bind(supersedesId, workspaceId),
		);
	}

	stmts.push(
		deps.db
			.prepare(
				`INSERT INTO audit_actions (id, workspace_id, entity_type, entity_id, action, previous_state_json, new_state_json, undone_at, summary_code, summary_params_json, created_at)
				 VALUES (?, ?, 'kb_memory', ?, 'kb_memory_create', ?, ?, NULL, 'kb_mem_saved_toast', '{}', ?)`,
			)
			.bind(
				auditId,
				workspaceId,
				memory.id,
				supersedesId ? JSON.stringify({ supersededId: supersedesId }) : null,
				JSON.stringify(memory),
				ts,
			),
	);

	await deps.db.batch(stmts);

	if (supersedesId) {
		await deleteByIdsBatched(deps.memoriesIndex, [supersedesId]);
	}
	const embedding = pipeline.embedding ?? (await embedMemoryText(deps.ai, memory.content));
	await deps.memoriesIndex.upsert([
		{ id: memory.id, values: embedding, metadata: { workspace_id: workspaceId } },
	]);

	return { outcome: pipeline.outcome, memory, auditId };
}

export async function updateMemory(
	deps: Pick<KbServiceDeps, "db" | "ai" | "memoriesIndex">,
	id: string,
	input: { kind?: KbMemoryKind; content?: string; expiresAt?: string | null },
	now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<{ memory: KbMemory; auditId: string }> {
	const prev = await getMemoryById(deps.db, id, workspaceId);
	if (!prev || prev.status === "deleted") {
		throw new KbServiceError(404, "kb_memory_not_found");
	}

	const nextContent = input.content ?? prev.content;
	const nextHash = await sha256Hex(normalizeMemoryContent(nextContent));
	const ts = now.toISOString();
	const updated: KbMemory = {
		...prev,
		kind: input.kind ?? prev.kind,
		content: nextContent,
		contentHash: nextHash,
		expiresAt: input.expiresAt !== undefined ? input.expiresAt : prev.expiresAt,
		updatedAt: ts,
	};
	const auditId = makeId("aud");

	const stmts: D1PreparedStatement[] = [
		deps.db
			.prepare(
				"UPDATE kb_memories SET kind = ?, content = ?, content_hash = ?, expires_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
			)
			.bind(
				updated.kind,
				updated.content,
				updated.contentHash,
				updated.expiresAt,
				ts,
				id,
				workspaceId,
			),
	];

	if (updated.status === "active") {
		stmts.push(
			deps.db
				.prepare("DELETE FROM kb_memories_fts_v2 WHERE memory_id = ? AND workspace_id = ?")
				.bind(id, workspaceId),
			deps.db
				.prepare(
					"INSERT INTO kb_memories_fts_v2 (memory_id, workspace_id, content) VALUES (?, ?, ?)",
				)
				.bind(id, workspaceId, updated.content),
		);
	}

	stmts.push(
		deps.db
			.prepare(
				`INSERT INTO audit_actions (id, workspace_id, entity_type, entity_id, action, previous_state_json, new_state_json, undone_at, summary_code, summary_params_json, created_at)
				 VALUES (?, ?, 'kb_memory', ?, 'kb_memory_update', ?, ?, NULL, 'kb_mem_updated_toast', '{}', ?)`,
			)
			.bind(auditId, workspaceId, id, JSON.stringify(prev), JSON.stringify(updated), ts),
	);

	await deps.db.batch(stmts);

	if (updated.status === "active") {
		const vec = await embedMemoryText(deps.ai, updated.content);
		await deps.memoriesIndex.upsert([
			{ id: updated.id, values: vec, metadata: { workspace_id: workspaceId } },
		]);
	}

	return { memory: updated, auditId };
}

export async function resolveMemoryConflict(
	deps: Pick<KbServiceDeps, "db" | "ai" | "memoriesIndex">,
	id: string,
	resolution: "replace_old" | "keep_both" | "cancel",
	now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<{ memory: KbMemory; auditId: string }> {
	const pending = await getMemoryById(deps.db, id, workspaceId);
	if (pending?.status !== "pending_conflict") {
		throw new KbServiceError(404, "kb_conflict_not_found");
	}

	const ts = now.toISOString();
	const auditId = makeId("aud");

	if (resolution === "cancel") {
		const cancelRes = await deps.db
			.prepare(
				"UPDATE kb_memories SET status = 'deleted', updated_at = ? WHERE id = ? AND workspace_id = ? AND status = 'pending_conflict'",
			)
			.bind(ts, id, workspaceId)
			.run();
		if (cancelRes.meta.changes === 0) {
			throw new KbServiceError(409, "kb_conflict_already_resolved");
		}
		await deps.db
			.prepare(
				`INSERT INTO audit_actions (id, workspace_id, entity_type, entity_id, action, previous_state_json, new_state_json, undone_at, summary_code, summary_params_json, created_at)
				 VALUES (?, ?, 'kb_memory', ?, 'kb_memory_conflict_cancel', ?, ?, NULL, 'kb_conflict_resolved_toast', '{}', ?)`,
			)
			.bind(
				auditId,
				workspaceId,
				id,
				JSON.stringify(pending),
				JSON.stringify({ status: "deleted" }),
				ts,
			)
			.run();
		return { memory: { ...pending, status: "deleted", updatedAt: ts }, auditId };
	}

	if (resolution === "keep_both") {
		if ((await countGlobalActiveVectors(deps.db)) >= GLOBAL_MAX_ACTIVE_VECTORS) {
			throw new KbServiceError(503, "DEMO_CAPACITY_REACHED");
		}
	}

	const oldId = pending.conflictWithId;
	// Atomically claim the pending_conflict row before writing FTS rows, superseding, or touching Vectorize.
	const claimRes = await deps.db
		.prepare(
			"UPDATE kb_memories SET status = 'active', supersedes_id = ?, conflict_with_id = NULL, updated_at = ? WHERE id = ? AND workspace_id = ? AND status = 'pending_conflict'",
		)
		.bind(resolution === "replace_old" ? oldId : null, ts, id, workspaceId)
		.run();
	if (claimRes.meta.changes === 0) {
		throw new KbServiceError(409, "kb_conflict_already_resolved");
	}

	const stmts: D1PreparedStatement[] = [
		deps.db
			.prepare("DELETE FROM kb_memories_fts_v2 WHERE memory_id = ? AND workspace_id = ?")
			.bind(id, workspaceId),
		deps.db
			.prepare("INSERT INTO kb_memories_fts_v2 (memory_id, workspace_id, content) VALUES (?, ?, ?)")
			.bind(id, workspaceId, pending.content),
	];

	if (resolution === "replace_old" && oldId) {
		stmts.push(
			deps.db
				.prepare(
					"UPDATE kb_memories SET status = 'superseded', updated_at = ? WHERE id = ? AND workspace_id = ?",
				)
				.bind(ts, oldId, workspaceId),
			deps.db
				.prepare("DELETE FROM kb_memories_fts_v2 WHERE memory_id = ? AND workspace_id = ?")
				.bind(oldId, workspaceId),
		);
	}

	stmts.push(
		deps.db
			.prepare(
				`INSERT INTO audit_actions (id, workspace_id, entity_type, entity_id, action, previous_state_json, new_state_json, undone_at, summary_code, summary_params_json, created_at)
				 VALUES (?, ?, 'kb_memory', ?, 'kb_memory_conflict_resolve', ?, ?, NULL, 'kb_conflict_resolved_toast', '{}', ?)`,
			)
			.bind(
				auditId,
				workspaceId,
				id,
				JSON.stringify({ pending, resolution, oldId }),
				JSON.stringify({ status: "active", resolution }),
				ts,
			),
	);

	await deps.db.batch(stmts);

	if (resolution === "replace_old" && oldId) {
		await deleteByIdsBatched(deps.memoriesIndex, [oldId]);
	}
	const vec = await embedMemoryText(deps.ai, pending.content);
	await deps.memoriesIndex.upsert([{ id, values: vec, metadata: { workspace_id: workspaceId } }]);

	return {
		memory: {
			...pending,
			status: "active",
			supersedesId: resolution === "replace_old" ? oldId : null,
			conflictWithId: null,
			updatedAt: ts,
		},
		auditId,
	};
}

export async function deleteMemory(
	deps: Pick<KbServiceDeps, "db" | "memoriesIndex">,
	id: string,
	now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<{ memory: KbMemory; auditId: string }> {
	const prev = await getMemoryById(deps.db, id, workspaceId);
	if (!prev || prev.status === "deleted") {
		throw new KbServiceError(404, "kb_memory_not_found");
	}

	const ts = now.toISOString();
	const auditId = makeId("aud");
	await deps.db.batch([
		deps.db
			.prepare(
				"UPDATE kb_memories SET status = 'deleted', updated_at = ? WHERE id = ? AND workspace_id = ?",
			)
			.bind(ts, id, workspaceId),
		deps.db
			.prepare("DELETE FROM kb_memories_fts_v2 WHERE memory_id = ? AND workspace_id = ?")
			.bind(id, workspaceId),
		deps.db
			.prepare(
				`INSERT INTO audit_actions (id, workspace_id, entity_type, entity_id, action, previous_state_json, new_state_json, undone_at, summary_code, summary_params_json, created_at)
				 VALUES (?, ?, 'kb_memory', ?, 'kb_memory_delete', ?, ?, NULL, 'kb_mem_deleted_toast', '{}', ?)`,
			)
			.bind(
				auditId,
				workspaceId,
				id,
				JSON.stringify(prev),
				JSON.stringify({ status: "deleted" }),
				ts,
			),
	]);
	await deleteByIdsBatched(deps.memoriesIndex, [id]);

	return { memory: { ...prev, status: "deleted", updatedAt: ts }, auditId };
}

interface AuditRow {
	id: string;
	entity_type: string;
	entity_id: string;
	action: string;
	previous_state_json: string | null;
	undone_at: string | null;
}

export async function undoKbAuditAction(
	deps: Pick<KbServiceDeps, "db" | "ai" | "docsIndex" | "memoriesIndex">,
	auditId: string,
	now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<UndoResponse> {
	const audit = await deps.db
		.prepare(
			"SELECT id, entity_type, entity_id, action, previous_state_json, undone_at FROM audit_actions WHERE id = ? AND workspace_id = ?",
		)
		.bind(auditId, workspaceId)
		.first<AuditRow>();

	if (!audit) {
		throw new KbServiceError(404, "audit_not_found");
	}
	if (audit.undone_at) {
		throw new KbServiceError(409, "already_undone");
	}

	const ts = now.toISOString();

	if (audit.action === "kb_document_delete") {
		const docRow = await deps.db
			.prepare("SELECT id, title, status FROM kb_documents WHERE id = ? AND workspace_id = ?")
			.bind(audit.entity_id, workspaceId)
			.first<{ id: string; title: string; status: KbDocumentStatus }>();
		if (!docRow) throw new KbServiceError(404, "kb_document_not_found");

		if (docRow.status === "deleted") {
			const globalVectors = await countGlobalActiveVectors(deps.db);
			if (globalVectors >= GLOBAL_MAX_ACTIVE_VECTORS) {
				throw new KbServiceError(503, "DEMO_CAPACITY_REACHED");
			}
			const docCountRow = await deps.db
				.prepare(
					"SELECT COUNT(*) AS count FROM kb_documents WHERE workspace_id = ? AND status IN ('active', 'indexing')",
				)
				.bind(workspaceId)
				.first<{ count: number }>();
			if ((docCountRow?.count ?? 0) >= MAX_WORKSPACE_KB_DOCS) {
				throw new KbServiceError(409, "WORKSPACE_DOC_LIMIT_REACHED");
			}
		}

		const chunksRes = await deps.db
			.prepare(
				"SELECT id, content, heading FROM kb_document_chunks WHERE document_id = ? AND workspace_id = ? ORDER BY chunk_index ASC LIMIT 1000",
			)
			.bind(audit.entity_id, workspaceId)
			.all<{ id: string; content: string; heading: string | null }>();

		const stmts: D1PreparedStatement[] = [
			deps.db
				.prepare(
					"UPDATE kb_documents SET status = 'active', updated_at = ? WHERE id = ? AND workspace_id = ?",
				)
				.bind(ts, audit.entity_id, workspaceId),
			deps.db
				.prepare(
					"UPDATE kb_document_chunks SET status = 'active' WHERE document_id = ? AND workspace_id = ?",
				)
				.bind(audit.entity_id, workspaceId),
		];
		for (const ch of chunksRes.results) {
			stmts.push(
				deps.db
					.prepare("DELETE FROM kb_document_chunks_fts_v2 WHERE chunk_id = ? AND workspace_id = ?")
					.bind(ch.id, workspaceId),
				deps.db
					.prepare(
						"INSERT INTO kb_document_chunks_fts_v2 (chunk_id, workspace_id, content, heading) VALUES (?, ?, ?, ?)",
					)
					.bind(ch.id, workspaceId, ch.content, ch.heading ?? ""),
			);
		}
		const claim = await deps.db
			.prepare(
				"UPDATE audit_actions SET undone_at = ? WHERE id = ? AND workspace_id = ? AND undone_at IS NULL",
			)
			.bind(ts, audit.id, workspaceId)
			.run();
		if ((claim.meta?.changes ?? 0) === 0) {
			throw new KbServiceError(409, "already_undone");
		}
		try {
			await deps.db.batch(stmts);
		} catch (err) {
			await deps.db
				.prepare("UPDATE audit_actions SET undone_at = NULL WHERE id = ? AND workspace_id = ?")
				.bind(audit.id, workspaceId)
				.run()
				.catch(() => undefined);
			throw err;
		}

		// Re-embed and re-upsert restored chunks via locked embeddinggemma-2 helper (Invariant #1)
		if (chunksRes.results.length > 0) {
			const embeddings = await embedDocumentChunks(
				deps.ai,
				docRow.title,
				chunksRes.results.map((ch) => ch.content),
			);
			const vectors = chunksRes.results.map((ch, idx) => ({
				id: ch.id,
				values: embeddings[idx] ?? [],
				metadata: { workspace_id: workspaceId },
			}));
			await deps.docsIndex.upsert(vectors);
		}

		return {
			ok: true,
			auditId: audit.id,
			entityType: audit.entity_type,
			entityId: audit.entity_id,
			action: audit.action,
		};
	}

	if (audit.action === "kb_memory_delete") {
		if (!audit.previous_state_json) {
			throw new KbServiceError(400, "missing_previous_state");
		}
		const prev = JSON.parse(audit.previous_state_json) as KbMemory;
		if (prev.id !== audit.entity_id) {
			throw new KbServiceError(400, "audit_state_mismatch");
		}
		const currentMem = await deps.db
			.prepare("SELECT status FROM kb_memories WHERE id = ? AND workspace_id = ?")
			.bind(prev.id, workspaceId)
			.first<{ status: KbMemoryStatus }>();
		if (
			currentMem?.status === "deleted" &&
			(prev.status === "active" || prev.status === "pending_conflict")
		) {
			if (prev.status === "active") {
				const globalVectors = await countGlobalActiveVectors(deps.db);
				if (globalVectors >= GLOBAL_MAX_ACTIVE_VECTORS) {
					throw new KbServiceError(503, "DEMO_CAPACITY_REACHED");
				}
			}
			const memCountRow = await deps.db
				.prepare(
					"SELECT COUNT(*) AS count FROM kb_memories WHERE workspace_id = ? AND status IN ('active', 'pending_conflict')",
				)
				.bind(workspaceId)
				.first<{ count: number }>();
			if ((memCountRow?.count ?? 0) >= MAX_WORKSPACE_KB_MEMORIES) {
				throw new KbServiceError(409, "WORKSPACE_MEMORY_LIMIT_REACHED");
			}
		}
		const stmts: D1PreparedStatement[] = [
			deps.db
				.prepare(
					"UPDATE kb_memories SET status = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
				)
				.bind(prev.status, ts, prev.id, workspaceId),
			deps.db
				.prepare("DELETE FROM kb_memories_fts_v2 WHERE memory_id = ? AND workspace_id = ?")
				.bind(prev.id, workspaceId),
		];
		if (prev.status === "active") {
			stmts.push(
				deps.db
					.prepare(
						"INSERT INTO kb_memories_fts_v2 (memory_id, workspace_id, content) VALUES (?, ?, ?)",
					)
					.bind(prev.id, workspaceId, prev.content),
			);
		}
		const claim = await deps.db
			.prepare(
				"UPDATE audit_actions SET undone_at = ? WHERE id = ? AND workspace_id = ? AND undone_at IS NULL",
			)
			.bind(ts, audit.id, workspaceId)
			.run();
		if ((claim.meta?.changes ?? 0) === 0) {
			throw new KbServiceError(409, "already_undone");
		}
		try {
			await deps.db.batch(stmts);
		} catch (err) {
			await deps.db
				.prepare("UPDATE audit_actions SET undone_at = NULL WHERE id = ? AND workspace_id = ?")
				.bind(audit.id, workspaceId)
				.run()
				.catch(() => undefined);
			throw err;
		}

		if (prev.status === "active") {
			const vec = await embedMemoryText(deps.ai, prev.content);
			await deps.memoriesIndex.upsert([
				{ id: prev.id, values: vec, metadata: { workspace_id: workspaceId } },
			]);
		}

		return {
			ok: true,
			auditId: audit.id,
			entityType: audit.entity_type,
			entityId: audit.entity_id,
			action: audit.action,
		};
	}

	throw new KbServiceError(400, "unsupported_undo_action");
}
