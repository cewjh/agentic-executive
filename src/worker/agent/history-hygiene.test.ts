import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import { stripHistoricalBase64Payloads } from "./history-hygiene";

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
});
