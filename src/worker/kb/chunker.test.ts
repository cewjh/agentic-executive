import { describe, expect, it } from "vitest";
import { chunkMarkdown, estimateTokens } from "./chunker";
import { formatDocChunk, formatDocQuery, formatMediaInput, formatMemoryText } from "./embeddings";

describe("KB chunker & embeddinggemma-2 prefixes", () => {
	it("applies mandatory text prefixes and forbids prefix on media", () => {
		expect(formatDocQuery("Q4 SLA")).toBe("task: search result | query: Q4 SLA");
		expect(formatDocChunk("Policy", "Body")).toBe("title: Policy | text: Body");
		expect(formatDocChunk("", "Body")).toBe("title: none | text: Body");
		expect(formatMemoryText("Prefer concise bullets")).toBe(
			"task: sentence similarity | query: Prefer concise bullets",
		);
		const uri = "data:image/png;base64,iVBORw0KGgo=";
		expect(formatMediaInput(uri)).toBe(uri);
		expect(() => formatMediaInput("not-a-data-uri")).toThrow();
	});

	it("chunks long Markdown while preserving headings and bounding chunk size", () => {
		const makePara = (tag: string) =>
			Array.from({ length: 180 }, (_, i) => `${tag}_word${i}`).join(" ");
		const md = `# Overview\n\n${makePara("p1")}\n\n## Details\n\n${makePara("p2")}\n\n${makePara("p3")}\n\n${makePara("p4")}`;
		const chunks = chunkMarkdown(md, { targetTokens: 450, maxTokens: 600, overlapTokens: 60 });

		expect(chunks.length).toBeGreaterThanOrEqual(3);
		expect(chunks[0]?.heading).toBe("Overview");
		expect(chunks.some((c) => c.heading === "Details")).toBe(true);
		expect(chunks.every((c, idx) => c.chunkIndex === idx)).toBe(true);
		expect(chunks.every((c) => c.tokenEstimate <= 650)).toBe(true);
		expect(estimateTokens("")).toBe(0);
	});
});
