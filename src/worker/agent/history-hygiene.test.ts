import type { UIMessage } from "ai";
import { describe, expect, it, vi } from "vitest";
import { hydrateLatestTurnR2Attachments, stripHistoricalBase64Payloads } from "./history-hygiene";

describe("Multimodal history hygiene", () => {
	it("strips inline base64 payloads from prior user turns while keeping latest user attachment", () => {
		const messages: UIMessage[] = [
			{
				id: "m1",
				role: "user",
				parts: [
					{ type: "text", text: "Analyze old board" },
					{
						type: "file",
						mediaType: "image/png",
						filename: "old-board.png",
						url: "data:image/png;base64,AAAA",
					},
				],
			},
			{
				id: "m2",
				role: "assistant",
				parts: [{ type: "text", text: "Extracted 3 tasks." }],
			},
			{
				id: "m3",
				role: "user",
				parts: [
					{ type: "text", text: "Now analyze this one" },
					{
						type: "file",
						mediaType: "image/png",
						filename: "new-board.png",
						url: "data:image/png;base64,BBBB",
					},
				],
			},
		];

		const cleaned = stripHistoricalBase64Payloads(messages);
		expect(cleaned[0]?.parts[1]).toEqual({
			type: "text",
			text: "[Prior turn attachment omitted: old-board.png]",
		});
		expect(cleaned[2]?.parts[1]).toEqual(messages[2]?.parts[1]);
	});

	it("preserves non-base64 R2 reference URLs across turns", () => {
		const messages: UIMessage[] = [
			{
				id: "m1",
				role: "user",
				parts: [
					{
						type: "file",
						mediaType: "application/pdf",
						filename: "policy.pdf",
						url: "/api/chat/attachments/s1/f1",
					},
				],
			},
			{ id: "m2", role: "user", parts: [{ type: "text", text: "Follow up" }] },
		];
		const cleaned = stripHistoricalBase64Payloads(messages);
		expect(cleaned[0]?.parts[0]).toEqual(messages[0]?.parts[0]);
	});

	it("hydrates only the latest user turn R2 attachments and blocks cross-session keys", async () => {
		const store = new Map<string, string>([
			["chat-attachments/s1/att-old", "old secret"],
			["chat-attachments/s1/att-note", "hello executive"],
			["chat-attachments/s2/att-other", "other session data"],
		]);
		const get = vi.fn(async (key: string) => {
			const val = store.get(key);
			if (val === undefined) return null;
			return {
				text: async () => val,
				arrayBuffer: async () => new TextEncoder().encode(val).buffer as ArrayBuffer,
			};
		});

		const messages: UIMessage[] = [
			{
				id: "m1",
				role: "user",
				parts: [
					{
						type: "text",
						text: "[Attachment: old.txt | text/plain | 10 bytes | r2Key: chat-attachments/s1/att-old]",
					},
				],
			},
			{
				id: "m2",
				role: "assistant",
				parts: [{ type: "text", text: "Noted." }],
			},
			{
				id: "m3",
				role: "user",
				parts: [
					{
						type: "text",
						text: "Read these\n\n[Attachment: note.md | text/markdown | 15 bytes | r2Key: chat-attachments/s1/att-note]\n\n[Attachment: steal.txt | text/plain | 18 bytes | r2Key: chat-attachments/s2/att-other]\n\n[Attachment: shot.png | image/png | 4 bytes | r2Key: chat-attachments/s1/att-img]",
					},
				],
			},
		];

		// Add binary image to mock store
		const getWithImg = vi.fn(async (key: string) => {
			if (key === "chat-attachments/s1/att-img") {
				const bytes = new Uint8Array([137, 80, 78, 71]);
				return {
					text: async () => "",
					arrayBuffer: async () => bytes.buffer,
				};
			}
			return get(key);
		});

		const hydrated = await hydrateLatestTurnR2Attachments(messages, { get: getWithImg }, "s1");

		// Prior turn untouched
		expect(hydrated[0]?.parts).toHaveLength(1);
		// Only session s1 keys from latest turn fetched (never att-old or s2/att-other)
		expect(getWithImg).toHaveBeenCalledTimes(2);
		expect(getWithImg).toHaveBeenCalledWith("chat-attachments/s1/att-note");
		expect(getWithImg).toHaveBeenCalledWith("chat-attachments/s1/att-img");
		expect(hydrated[2]?.parts).toEqual([
			messages[2]?.parts[0],
			{ type: "text", text: "[Attached file content: note.md]\nhello executive" },
			{
				type: "file",
				mediaType: "image/png",
				filename: "shot.png",
				url: "data:image/png;base64,iVBORw==",
			},
		]);
		// Original messages array was not mutated
		expect(messages[2]?.parts).toHaveLength(1);
	});

	it("emits explicit notice for Office attachments and enforces per-turn binary byte cap", async () => {
		const bigPdf = new Uint8Array(5 * 1024 * 1024);
		const get = vi.fn(async (key: string) => {
			if (key === "chat-attachments/s1/att-deck") {
				return {
					text: async () => "",
					arrayBuffer: async () => new Uint8Array([1, 2]).buffer,
				};
			}
			if (key === "chat-attachments/s1/att-big") {
				return {
					text: async () => "",
					arrayBuffer: async () => bigPdf.buffer,
				};
			}
			return null;
		});

		const messages: UIMessage[] = [
			{
				id: "m1",
				role: "user",
				parts: [
					{
						type: "text",
						text: "[Attachment: deck.pptx | application/vnd.openxmlformats-officedocument.presentationml.presentation | 2 bytes | r2Key: chat-attachments/s1/att-deck]\n\n[Attachment: huge.pdf | application/pdf | 5242880 bytes | r2Key: chat-attachments/s1/att-big]",
					},
				],
			},
		];

		const hydrated = await hydrateLatestTurnR2Attachments(messages, { get }, "s1");
		const added = hydrated[0]?.parts.slice(1) ?? [];
		expect(added).toHaveLength(2);
		expect(added[0]).toEqual(
			expect.objectContaining({
				type: "text",
				text: expect.stringContaining('Office attachment "deck.pptx"'),
			}),
		);
		expect(added[1]).toEqual(
			expect.objectContaining({
				type: "text",
				text: expect.stringContaining("omitted from inline context due to per-turn binary budget"),
			}),
		);
	});
});
