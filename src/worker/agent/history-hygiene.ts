import type { UIMessage } from "ai";

function isInlineBase64DataUrl(url: string | undefined): boolean {
	return typeof url === "string" && /^data:[^;,]+;base64,/i.test(url);
}

/**
 * Strips inline base64 image/file payloads from prior user turns while keeping
 * multimodal payloads intact on the most recent user message (Invariant #4).
 * Reduces multi-turn multimodal token usage and prevents DO SQLite bloat.
 */
export function stripHistoricalBase64Payloads(messages: readonly UIMessage[]): UIMessage[] {
	let lastUserIdx = -1;
	for (let i = messages.length - 1; i >= 0; i -= 1) {
		if (messages[i]?.role === "user") {
			lastUserIdx = i;
			break;
		}
	}

	return messages.map((msg, idx) => {
		if (msg.role !== "user" || idx === lastUserIdx) {
			return msg;
		}
		let changed = false;
		const nextParts = msg.parts.map((part) => {
			if (part.type === "file" && isInlineBase64DataUrl(part.url)) {
				changed = true;
				const label = part.filename || part.mediaType || "attachment";
				return {
					type: "text" as const,
					text: `[Prior turn attachment omitted: ${label}]`,
				};
			}
			return part;
		});
		return changed ? { ...msg, parts: nextParts } : msg;
	});
}
