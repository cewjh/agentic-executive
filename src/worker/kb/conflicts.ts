import { streamText } from "ai";
import { z } from "zod";
import { DEFAULT_WORKSPACE_ID } from "../../shared/constants";
import type { KbMemoryKind } from "../../shared/types";
import type { AppEnv } from "../env";
import { createRoutedChatModel, type PrivacyMode } from "../llm/router";
import { type EmbeddingRunner, embedMemoryText } from "./embeddings";
import { buildFts5MatchQuery, sanitizeFtsWorkspaceId, type VectorQueryRunner } from "./retrieval";

export type ConflictOutcome = "NOOP" | "ADD" | "SUPERSEDE" | "CONFLICT";

export interface MemoryCandidate {
	id: string;
	kind: KbMemoryKind;
	content: string;
	source: string;
	score: number;
}

export interface ReconcileDecision {
	outcome: ConflictOutcome;
	targetId: string | null;
	reason: string;
}

export type MemoryReconciler = (
	newContent: string,
	newKind: KbMemoryKind,
	candidates: readonly MemoryCandidate[],
) => Promise<ReconcileDecision>;

export const ReconcileDecisionSchema = z.object({
	outcome: z.enum(["NOOP", "ADD", "SUPERSEDE", "CONFLICT"]),
	targetId: z.string().nullable().default(null),
	reason: z.string().max(400).default(""),
});

export function normalizeMemoryContent(content: string): string {
	return content.trim().replace(/\s+/g, " ").toLocaleLowerCase("tr-TR");
}

export async function sha256Hex(text: string): Promise<string> {
	const data = new TextEncoder().encode(text);
	const digest = await crypto.subtle.digest("SHA-256", data);
	const bytes = new Uint8Array(digest);
	let hex = "";
	for (const byte of bytes) {
		hex += byte.toString(16).padStart(2, "0");
	}
	return hex;
}

export function createLlmMemoryReconciler(
	env: Pick<AppEnv, "AI" | "AI_GATEWAY_ID" | "GEMINI_API_KEY">,
	privacyMode: PrivacyMode = "standard",
): MemoryReconciler {
	return async (newContent, newKind, candidates) => {
		const { model } = createRoutedChatModel(env, { privacyMode });
		const candidateList = candidates
			.map((c) => `- id: ${c.id} | kind: ${c.kind} | content: ${JSON.stringify(c.content)}`)
			.join("\n");

		try {
			const result = streamText({
				model,
				temperature: 0,
				maxOutputTokens: 2048,
				system:
					'You reconcile a new executive memory against existing active memories. Reply ONLY with compact JSON: {"outcome":"NOOP|ADD|SUPERSEDE|CONFLICT","targetId":string|null,"reason":string}. Use NOOP if already stated, ADD if unrelated/compatible, SUPERSEDE only if unambiguously replacing an older fact with explicit update wording, and CONFLICT if contradictory or ambiguous (never guess overwrite).',
				prompt: `New memory (kind: ${newKind}): ${JSON.stringify(newContent)}\n\nExisting candidates:\n${candidateList}`,
			});
			const fullText = await result.text;
			const jsonText = fullText
				.trim()
				.replace(/^```(?:json)?\s*/i, "")
				.replace(/\s*```$/, "");
			const parsed = ReconcileDecisionSchema.safeParse(JSON.parse(jsonText));
			if (!parsed.success) {
				return {
					outcome: "CONFLICT",
					targetId: candidates[0]?.id ?? null,
					reason: "reconciler_parse_fallback",
				};
			}
			const exactTarget =
				parsed.data.targetId && candidates.some((c) => c.id === parsed.data.targetId)
					? parsed.data.targetId
					: null;
			if (parsed.data.outcome === "ADD") {
				return { outcome: "ADD", targetId: null, reason: parsed.data.reason };
			}
			if (parsed.data.outcome === "NOOP") {
				return {
					outcome: exactTarget ? "NOOP" : "CONFLICT",
					targetId: exactTarget ?? candidates[0]?.id ?? null,
					reason: exactTarget ? parsed.data.reason : "invalid_noop_target",
				};
			}
			if (parsed.data.outcome === "SUPERSEDE" && !exactTarget) {
				// Never silently guess overwrite target (Invariant #3)
				return {
					outcome: "CONFLICT",
					targetId: candidates[0]?.id ?? null,
					reason: "invalid_supersede_target",
				};
			}
			return {
				outcome: parsed.data.outcome,
				targetId: exactTarget ?? candidates[0]?.id ?? null,
				reason: parsed.data.reason,
			};
		} catch {
			// Safe failure mode: never silently overwrite or drop on reconciler failure
			return {
				outcome: "CONFLICT",
				targetId: candidates[0]?.id ?? null,
				reason: "reconciler_error_fallback",
			};
		}
	};
}

export interface ConflictPipelineDeps {
	db: D1Database;
	ai: EmbeddingRunner;
	memoriesIndex: VectorQueryRunner;
	reconciler: MemoryReconciler;
}

export interface ConflictPipelineResult {
	outcome: ConflictOutcome;
	contentHash: string;
	embedding: number[] | null;
	existingMemoryId: string | null;
	targetId: string | null;
	candidates: MemoryCandidate[];
	reason: string;
}

const MEMORY_SIMILARITY_THRESHOLD = 0.6;

/**
 * 4-step Mem0-v3-informed memory conflict pipeline:
 * 1. Exact normalized SHA-256 hash match in D1 -> NOOP ($0)
 * 2. Parallel kb-memories cosine >= 0.60 + D1 FTS5 top-5 candidates -> active D1 hydration
 * 3. Zero candidates (~70-85% of writes) -> fast-path ADD ($0 LLM)
 * 4. Selective LLM reconciliation -> NOOP | ADD | SUPERSEDE | CONFLICT
 */
export async function detectMemoryConflict(
	deps: ConflictPipelineDeps,
	input: { content: string; kind: KbMemoryKind; workspaceId?: string; excludeId?: string },
): Promise<ConflictPipelineResult> {
	const workspaceId = input.workspaceId ?? DEFAULT_WORKSPACE_ID;
	const safeWsId = sanitizeFtsWorkspaceId(workspaceId);
	const normalized = normalizeMemoryContent(input.content);
	const contentHash = await sha256Hex(normalized);

	// Step 1: exact normalized SHA-256 hash check scoped by workspace
	const exact = await deps.db
		.prepare(
			"SELECT id FROM kb_memories WHERE workspace_id = ? AND content_hash = ? AND status = 'active' LIMIT 1",
		)
		.bind(workspaceId, contentHash)
		.first<{ id: string }>();
	if (exact && exact.id !== input.excludeId) {
		return {
			outcome: "NOOP",
			contentHash,
			embedding: null,
			existingMemoryId: exact.id,
			targetId: exact.id,
			candidates: [],
			reason: "exact_hash_match",
		};
	}

	// Step 2: parallel cosine >= 0.60 + FTS5 v2 top-5 scoped by workspace
	const embedding = await embedMemoryText(deps.ai, input.content);
	const ftsQuery = buildFts5MatchQuery(input.content);
	const scopedFtsQuery =
		ftsQuery && safeWsId ? `workspace_id:"${safeWsId}" AND (${ftsQuery})` : null;

	const [vecRes, ftsRes] = await Promise.all([
		deps.memoriesIndex.query(embedding, {
			topK: 10,
			filter: { workspace_id: workspaceId },
		}),
		scopedFtsQuery
			? deps.db
					.prepare(
						"SELECT memory_id FROM kb_memories_fts_v2 WHERE kb_memories_fts_v2 MATCH ? ORDER BY bm25(kb_memories_fts_v2) LIMIT 5",
					)
					.bind(scopedFtsQuery)
					.all<{ memory_id: string }>()
			: Promise.resolve({ results: [] as Array<{ memory_id: string }> }),
	]);

	const scoreMap = new Map<string, number>();
	for (const match of vecRes.matches) {
		if (match.score >= MEMORY_SIMILARITY_THRESHOLD && match.id !== input.excludeId) {
			scoreMap.set(match.id, match.score);
		}
	}
	for (const row of ftsRes.results) {
		if (row.memory_id !== input.excludeId && !scoreMap.has(row.memory_id)) {
			scoreMap.set(row.memory_id, 0.5);
		}
	}

	const candidateIds = [...scoreMap.keys()];
	if (candidateIds.length === 0) {
		// Step 3: zero candidates -> fast-path ADD ($0 LLM)
		return {
			outcome: "ADD",
			contentHash,
			embedding,
			existingMemoryId: null,
			targetId: null,
			candidates: [],
			reason: "no_candidates",
		};
	}

	const placeholders = candidateIds.map(() => "?").join(", ");
	const activeRows = await deps.db
		.prepare(
			`SELECT id, kind, content, source FROM kb_memories WHERE id IN (${placeholders}) AND workspace_id = ? AND status = 'active'`,
		)
		.bind(...candidateIds, workspaceId)
		.all<{ id: string; kind: KbMemoryKind; content: string; source: string }>();

	const candidates: MemoryCandidate[] = activeRows.results
		.map((r) => ({
			...r,
			score: scoreMap.get(r.id) ?? 0,
		}))
		.sort((a, b) => b.score - a.score);

	if (candidates.length === 0) {
		return {
			outcome: "ADD",
			contentHash,
			embedding,
			existingMemoryId: null,
			targetId: null,
			candidates: [],
			reason: "all_candidates_inactive",
		};
	}

	// Step 4: selective LLM reconciliation
	const decision = await deps.reconciler(input.content, input.kind, candidates);
	return {
		outcome: decision.outcome,
		contentHash,
		embedding,
		existingMemoryId: decision.outcome === "NOOP" ? decision.targetId : null,
		targetId: decision.targetId,
		candidates,
		reason: decision.reason,
	};
}
