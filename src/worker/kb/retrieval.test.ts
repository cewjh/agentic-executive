import { describe, expect, it } from "vitest";
import { EMBEDDING_DIMENSIONS } from "../../shared/constants";
import { buildFts5MatchQuery, hybridSearchKnowledge, reciprocalRankFusion } from "./retrieval";

function fakeVec() {
	return Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i === 0 ? 1 : 0));
}

function makeMockDb(activeDocRows: unknown[], activeMemRows: unknown[]) {
	return {
		prepare(sql: string) {
			return {
				bind(..._args: unknown[]) {
					return {
						async all() {
							if (sql.includes("FROM kb_document_chunks_fts")) {
								return { results: [{ chunk_id: "d1:0" }, { chunk_id: "zombie:0" }] };
							}
							if (sql.includes("FROM kb_memories_fts")) {
								return { results: [{ memory_id: "m1" }] };
							}
							if (sql.includes("FROM kb_document_chunks c")) {
								return { results: activeDocRows };
							}
							if (sql.includes("FROM kb_memories")) {
								return { results: activeMemRows };
							}
							return { results: [] };
						},
					};
				},
			};
		},
	} as unknown as D1Database;
}

describe("KB hybrid RRF retrieval & zero-zombie hydration", () => {
	it("ranks items present in both dense and lexical lists above single-list matches", () => {
		const fused = reciprocalRankFusion([
			["a", "b", "c"],
			["b", "d", "a"],
		]);
		expect(fused[0]?.id).toBe("b");
		expect(fused[1]?.id).toBe("a");
		expect((fused[0]?.score ?? 0) > (fused[2]?.score ?? 0)).toBe(true);
	});

	it("sanitizes FTS5 queries cleanly including Turkish letters", () => {
		expect(buildFts5MatchQuery("Güvenlik politikası: Q4!")).toBe(
			'"Güvenlik" OR "politikası" OR "Q4"',
		);
		expect(buildFts5MatchQuery("? ! ,")).toBeNull();
	});

	it("drops zombie IDs returned by Vectorize when D1 hydration excludes deleted rows", async () => {
		const result = await hybridSearchKnowledge(
			{
				db: makeMockDb(
					[
						{
							chunk_id: "d1:0",
							document_id: "d1",
							title: "SLA Policy",
							heading: "Uptime",
							content: "99.9% target",
						},
					],
					[
						{
							id: "m1",
							kind: "rule",
							content: "Reply in concise bullet points",
							source: "chat",
						},
					],
				),
				ai: {
					async run() {
						return { data: [{ index: 0, embedding: fakeVec() }] };
					},
				},
				docsIndex: {
					async query() {
						return {
							matches: [
								{ id: "zombie:0", score: 0.99 },
								{ id: "d1:0", score: 0.85 },
							],
						};
					},
				},
				memoriesIndex: {
					async query() {
						return {
							matches: [
								{ id: "m-deleted", score: 0.95 },
								{ id: "m1", score: 0.81 },
							],
						};
					},
				},
			},
			{ query: "SLA uptime", topKDocs: 4, topKMemories: 4 },
		);

		expect(result.docs.map((d) => d.chunkId)).toEqual(["d1:0"]);
		expect(result.memories.map((m) => m.id)).toEqual(["m1"]);
	});
});
