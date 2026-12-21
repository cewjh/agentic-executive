import { DEFAULT_WORKSPACE_ID } from "../../shared/constants";
import type { KbMemoryKind, KbSearchResult } from "../../shared/types";
import { type EmbeddingRunner, embedDocumentQuery, embedMemoryText } from "./embeddings";

export function sanitizeFtsWorkspaceId(workspaceId: string): string {
	return workspaceId.replace(/[^a-zA-Z0-9_]/g, "");
}

export interface RankedId {
	id: string;
	rank: number;
}

/**
 * Reciprocal Rank Fusion: score(id) = sum(1 / (k + rank)) with 1-based ranks.
 */
export function reciprocalRankFusion(
	lists: ReadonlyArray<ReadonlyArray<string>>,
	k = 60,
): Array<{ id: string; score: number }> {
	const scores = new Map<string, number>();
	for (const list of lists) {
		const seen = new Set<string>();
		let rank = 1;
		for (const id of list) {
			if (!id || seen.has(id)) continue;
			seen.add(id);
			scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank));
			rank += 1;
		}
	}
	return [...scores.entries()]
		.map(([id, score]) => ({ id, score }))
		.sort((a, b) => b.score - a.score);
}

/** Builds a safe FTS5 MATCH query from arbitrary user text (unicode61 tokenizer). */
export function buildFts5MatchQuery(input: string): string | null {
	const tokens = input
		.split(/[^\p{L}\p{N}]+/u)
		.map((t) => t.trim())
		.filter((t) => t.length >= 2)
		.slice(0, 12);
	if (tokens.length === 0) return null;
	return tokens.map((t) => `"${t}"`).join(" OR ");
}

export interface VectorQueryRunner {
	query(
		vector: number[],
		options: { topK: number; filter?: Record<string, string | number | boolean> },
	): Promise<{ matches: ReadonlyArray<{ id: string; score: number }> }>;
}

export interface HybridRetrievalDeps {
	db: D1Database;
	ai: EmbeddingRunner;
	docsIndex: VectorQueryRunner;
	memoriesIndex: VectorQueryRunner;
}

interface HydratedChunkRow {
	chunk_id: string;
	document_id: string;
	title: string;
	heading: string | null;
	content: string;
}

interface HydratedMemoryRow {
	id: string;
	kind: KbMemoryKind;
	content: string;
	source: string;
}

function makePlaceholders(count: number): string {
	return Array.from({ length: count }, () => "?").join(", ");
}

/**
 * Dual-index zero-zombie hybrid retrieval (Invariant #2):
 * - Parallel Vectorize queries scoped strictly by tenant metadata filter (workspace_id)
 *   with NO semantic/category hard-filters
 * - Parallel D1 FTS5 v2 BM25 queries scoped by workspace_id merged via RRF (k=60)
 * - Over-fetches (topK + 5) and hydrates strictly WHERE workspace_id = ? AND status = 'active' from D1
 */
export async function hybridSearchKnowledge(
	deps: HybridRetrievalDeps,
	params: { query: string; workspaceId?: string; topKDocs?: number; topKMemories?: number },
): Promise<KbSearchResult> {
	const workspaceId = params.workspaceId ?? DEFAULT_WORKSPACE_ID;
	const safeWsId = sanitizeFtsWorkspaceId(workspaceId);
	const topKDocs = params.topKDocs ?? 8;
	const topKMemories = params.topKMemories ?? 5;
	const fetchDocs = topKDocs + 5;
	const fetchMemories = topKMemories + 5;
	const ftsQuery = buildFts5MatchQuery(params.query);
	const scopedFtsQuery =
		ftsQuery && safeWsId ? `workspace_id:"${safeWsId}" AND (${ftsQuery})` : null;

	const [docVec, memVec] = await Promise.all([
		embedDocumentQuery(deps.ai, params.query),
		embedMemoryText(deps.ai, params.query),
	]);

	const [docVecRes, memVecRes, docFtsRes, memFtsRes] = await Promise.all([
		deps.docsIndex.query(docVec, { topK: fetchDocs, filter: { workspace_id: workspaceId } }),
		deps.memoriesIndex.query(memVec, {
			topK: fetchMemories,
			filter: { workspace_id: workspaceId },
		}),
		scopedFtsQuery
			? deps.db
					.prepare(
						"SELECT chunk_id FROM kb_document_chunks_fts_v2 WHERE kb_document_chunks_fts_v2 MATCH ? ORDER BY bm25(kb_document_chunks_fts_v2) LIMIT ?",
					)
					.bind(scopedFtsQuery, fetchDocs)
					.all<{ chunk_id: string }>()
			: Promise.resolve({ results: [] as Array<{ chunk_id: string }> }),
		scopedFtsQuery
			? deps.db
					.prepare(
						"SELECT memory_id FROM kb_memories_fts_v2 WHERE kb_memories_fts_v2 MATCH ? ORDER BY bm25(kb_memories_fts_v2) LIMIT ?",
					)
					.bind(scopedFtsQuery, fetchMemories)
					.all<{ memory_id: string }>()
			: Promise.resolve({ results: [] as Array<{ memory_id: string }> }),
	]);

	const fusedDocs = reciprocalRankFusion([
		docVecRes.matches.map((m) => m.id),
		docFtsRes.results.map((r) => r.chunk_id),
	]);
	const fusedMems = reciprocalRankFusion([
		memVecRes.matches.map((m) => m.id),
		memFtsRes.results.map((r) => r.memory_id),
	]);

	const docIds = fusedDocs.map((d) => d.id);
	const memIds = fusedMems.map((m) => m.id);

	const [docRows, memRows] = await Promise.all([
		docIds.length > 0
			? deps.db
					.prepare(
						`SELECT c.id AS chunk_id, c.document_id, d.title, c.heading, c.content
						 FROM kb_document_chunks c
						 INNER JOIN kb_documents d ON d.id = c.document_id
						 WHERE c.id IN (${makePlaceholders(docIds.length)})
						   AND c.workspace_id = ?
						   AND d.workspace_id = ?
						   AND c.status = 'active'
						   AND d.status = 'active'`,
					)
					.bind(...docIds, workspaceId, workspaceId)
					.all<HydratedChunkRow>()
			: Promise.resolve({ results: [] as HydratedChunkRow[] }),
		memIds.length > 0
			? deps.db
					.prepare(
						`SELECT id, kind, content, source
						 FROM kb_memories
						 WHERE id IN (${makePlaceholders(memIds.length)})
						   AND workspace_id = ?
						   AND status = 'active'`,
					)
					.bind(...memIds, workspaceId)
					.all<HydratedMemoryRow>()
			: Promise.resolve({ results: [] as HydratedMemoryRow[] }),
	]);

	const activeDocs = new Map(docRows.results.map((r) => [r.chunk_id, r]));
	const activeMems = new Map(memRows.results.map((r) => [r.id, r]));

	const docs: KbSearchResult["docs"] = [];
	for (const entry of fusedDocs) {
		const row = activeDocs.get(entry.id);
		if (!row) continue;
		docs.push({
			chunkId: row.chunk_id,
			documentId: row.document_id,
			title: row.title,
			heading: row.heading,
			content: row.content,
			score: Number(entry.score.toFixed(6)),
		});
		if (docs.length >= topKDocs) break;
	}

	const memories: KbSearchResult["memories"] = [];
	for (const entry of fusedMems) {
		const row = activeMems.get(entry.id);
		if (!row) continue;
		memories.push({
			id: row.id,
			kind: row.kind,
			content: row.content,
			source: row.source,
			score: Number(entry.score.toFixed(6)),
		});
		if (memories.length >= topKMemories) break;
	}

	return { docs, memories };
}
