import { describe, expect, it, vi } from "vitest";
import { EMBEDDING_DIMENSIONS } from "../../shared/constants";
import { detectMemoryConflict, normalizeMemoryContent, sha256Hex } from "./conflicts";

function fakeVec() {
	return Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i === 0 ? 1 : 0));
}

function makeDb(opts: { exactId?: string; activeCandidates?: unknown[] }) {
	return {
		prepare(sql: string) {
			return {
				bind(..._args: unknown[]) {
					return {
						async first() {
							if (sql.includes("content_hash = ?")) {
								return opts.exactId ? { id: opts.exactId } : null;
							}
							return null;
						},
						async all() {
							if (sql.includes("FROM kb_memories_fts")) {
								return { results: [] };
							}
							if (sql.includes("FROM kb_memories WHERE id IN")) {
								return { results: opts.activeCandidates ?? [] };
							}
							return { results: [] };
						},
					};
				},
			};
		},
	} as unknown as D1Database;
}

describe("4-step memory conflict detection pipeline", () => {
	it("returns NOOP on exact normalized SHA-256 hash match with zero LLM calls", async () => {
		const reconciler = vi.fn();
		const res = await detectMemoryConflict(
			{
				db: makeDb({ exactId: "m-existing" }),
				ai: { run: vi.fn() },
				memoriesIndex: { query: vi.fn() },
				reconciler,
			},
			{ content: "  CEO prefers morning briefs ", kind: "preference" },
		);
		expect(res.outcome).toBe("NOOP");
		expect(res.existingMemoryId).toBe("m-existing");
		expect(reconciler).not.toHaveBeenCalled();
	});

	it("fast-paths ADD with zero LLM calls when no vector or FTS5 candidates match", async () => {
		const reconciler = vi.fn();
		const res = await detectMemoryConflict(
			{
				db: makeDb({}),
				ai: {
					async run() {
						return { data: [{ index: 0, embedding: fakeVec() }] };
					},
				},
				memoriesIndex: {
					async query() {
						return { matches: [{ id: "m-far", score: 0.41 }] };
					},
				},
				reconciler,
			},
			{ content: "Board meets every third Thursday", kind: "fact" },
		);
		expect(res.outcome).toBe("ADD");
		expect(res.reason).toBe("no_candidates");
		expect(reconciler).not.toHaveBeenCalled();
	});

	it("returns SUPERSEDE and CONFLICT when reconciler sees active candidates", async () => {
		const candidates = [
			{ id: "m-1", kind: "rule", content: "Deploy freeze starts Dec 20", source: "chat" },
		];
		const baseDeps = {
			db: makeDb({ activeCandidates: candidates }),
			ai: {
				async run() {
					return { data: [{ index: 0, embedding: fakeVec() }] };
				},
			},
			memoriesIndex: {
				async query() {
					return { matches: [{ id: "m-1", score: 0.88 }] };
				},
			},
		};

		const superseded = await detectMemoryConflict(
			{
				...baseDeps,
				reconciler: async () => ({
					outcome: "SUPERSEDE",
					targetId: "m-1",
					reason: "explicit_update",
				}),
			},
			{ content: "Update: Deploy freeze moved to Dec 22", kind: "rule" },
		);
		expect(superseded.outcome).toBe("SUPERSEDE");
		expect(superseded.targetId).toBe("m-1");

		const conflicted = await detectMemoryConflict(
			{
				...baseDeps,
				reconciler: async () => ({
					outcome: "CONFLICT",
					targetId: "m-1",
					reason: "contradiction",
				}),
			},
			{ content: "There is no deploy freeze in December", kind: "rule" },
		);
		expect(conflicted.outcome).toBe("CONFLICT");
		expect(conflicted.targetId).toBe("m-1");
	});

	it("produces stable Turkish-normalized hashes", async () => {
		const a = await sha256Hex(normalizeMemoryContent("İSTANBUL   Ofisi"));
		const b = await sha256Hex(normalizeMemoryContent("istanbul ofisi"));
		expect(a).toBe(b);
	});
});
