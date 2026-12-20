import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import {
	buildDocumentSummaryPreview,
	generateDocumentSummary,
	MAX_SUMMARY_HEADINGS,
	MAX_SUMMARY_INPUT_CHARS,
	MAX_SUMMARY_OUTPUT_CHARS,
	normalizeDocumentSummary,
} from "./summarizer";

function makeTextStreamModel(text: string) {
	return new MockLanguageModelV4({
		doStream: async () => ({
			stream: simulateReadableStream({
				chunks: [
					{ type: "stream-start", warnings: [] },
					{ type: "text-start", id: "s1" },
					{ type: "text-delta", id: "s1", delta: text },
					{ type: "text-end", id: "s1" },
					{
						type: "finish",
						finishReason: { unified: "stop", raw: "stop" },
						usage: {
							inputTokens: { total: 20, noCache: 20, cacheRead: 0, cacheWrite: 0 },
							outputTokens: { total: 10, text: 10, reasoning: 0 },
						},
					},
				],
			}),
		}),
	});
}

const dummyEnv = {
	AI: {} as Ai,
	AI_GATEWAY_ID: undefined,
	GEMINI_API_KEY: undefined,
};

describe("Knowledge Hub document summarizer", () => {
	it("deduplicates and caps headings and truncates markdown excerpt", () => {
		const headings = Array.from({ length: 20 }, (_, i) => `Heading ${i % 17}`);
		headings.push("   ", "Heading 0");
		const longBody = "A".repeat(MAX_SUMMARY_INPUT_CHARS + 500);

		const preview = buildDocumentSummaryPreview({
			title: "Q4 Notes",
			markdown: longBody,
			headings,
		});

		expect(preview).toContain("Title: Q4 Notes");
		const headingLine = preview.split("\n").find((line) => line.startsWith("Headings: "));
		expect(headingLine).toBeDefined();
		const renderedHeadings = headingLine?.replace("Headings: ", "").split(" | ") ?? [];
		expect(renderedHeadings).toHaveLength(MAX_SUMMARY_HEADINGS);
		expect(new Set(renderedHeadings).size).toBe(MAX_SUMMARY_HEADINGS);

		const excerptPart = preview.split("Excerpt:\n")[1] ?? "";
		expect(excerptPart.length).toBe(MAX_SUMMARY_INPUT_CHARS);
	});

	it("returns empty preview when both headings and markdown are blank", () => {
		expect(
			buildDocumentSummaryPreview({
				title: "Empty",
				markdown: "   \n\t  ",
				headings: ["", "   "],
			}),
		).toBe("");
	});

	it("normalizes fences, quotes, control chars, newlines, and caps length", () => {
		expect(normalizeDocumentSummary('```text\n"Hello\u0000\n  world   summary."\n```')).toBe(
			"Hello world summary.",
		);
		expect(normalizeDocumentSummary("   ")).toBeNull();
		expect(normalizeDocumentSummary("ok")).toBeNull();

		const overlong = `Summary ${"word ".repeat(60)}`;
		const normalized = normalizeDocumentSummary(overlong);
		expect(normalized).not.toBeNull();
		expect(normalized?.length).toBeLessThanOrEqual(MAX_SUMMARY_OUTPUT_CHARS);
		expect(normalized?.endsWith("…")).toBe(true);
	});

	it("generates a normalized summary via streamText and degrades cleanly on errors", async () => {
		const model = makeTextStreamModel(
			'"Covers Q4 API auth migration milestones, JWT cutover checklist, and rollback owners."',
		);
		const summary = await generateDocumentSummary(
			dummyEnv,
			{
				title: "Auth Migration",
				markdown: "# Plan\nJWT cutover checklist and rollback owners.",
				headings: ["Plan"],
				locale: "en",
			},
			{ modelOverride: model },
		);
		expect(summary).toBe(
			"Covers Q4 API auth migration milestones, JWT cutover checklist, and rollback owners.",
		);

		const failingModel = new MockLanguageModelV4({
			doStream: async () => {
				throw new Error("provider_down");
			},
		});
		const fallback = await generateDocumentSummary(
			dummyEnv,
			{ title: "Auth Migration", markdown: "Some content here." },
			{ modelOverride: failingModel },
		);
		expect(fallback).toBeNull();
	});

	it("skips model invocation when document content is empty", async () => {
		const doStream = vi.fn();
		const spyModel = new MockLanguageModelV4({ doStream });
		const summary = await generateDocumentSummary(
			dummyEnv,
			{ title: "Blank PDF", markdown: "   " },
			{ modelOverride: spyModel },
		);
		expect(summary).toBeNull();
		expect(doStream).not.toHaveBeenCalled();
	});
});
