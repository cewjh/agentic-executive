import type { UIMessage } from "ai";

const ATTACHMENT_MARKER_GLOBAL_RE =
	/\[Attachment:\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*(\d+)\s*bytes\s*\|\s*r2Key:\s*([^\]]+?)\s*\]/g;

const TEXT_ATTACHMENT_MIMES = new Set(["text/plain", "text/markdown", "text/csv"]);
const BINARY_MULTIMODAL_MIMES = new Set([
	"image/png",
	"image/jpeg",
	"image/webp",
	"application/pdf",
]);
const MAX_TEXT_ATTACHMENT_CHARS = 24_000;
const MAX_TURN_BINARY_BYTES = 4 * 1024 * 1024;
const SAFE_SEGMENT_RE = /^[a-zA-Z0-9_-]{1,64}$/;

function isInlineBase64DataUrl(url: string | undefined): boolean {
	return typeof url === "string" && /^data:[^;,]+;base64,/i.test(url);
}

function uint8ToBase64(bytes: Uint8Array): string {
	const chunkSize = 0x8000;
	const parts: string[] = [];
	for (let i = 0; i < bytes.length; i += chunkSize) {
		const slice = bytes.subarray(i, i + chunkSize);
		parts.push(String.fromCharCode(...slice));
	}
	return btoa(parts.join(""));
}

export interface MinimalR2Bucket {
	get(key: string): Promise<{
		text(): Promise<string>;
		arrayBuffer(): Promise<ArrayBuffer>;
	} | null>;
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

/**
 * Hydrates R2 attachment markers on the MOST RECENT user turn only into ephemeral
 * text/file parts for the LLM call (never persisted back into DO SQLite).
 * Enforces strict session-prefix ownership so a prompt can never read another session's R2 key.
 */
export async function hydrateLatestTurnR2Attachments(
	messages: readonly UIMessage[],
	bucket: MinimalR2Bucket,
	sessionId: string,
	workspaceId?: string,
): Promise<UIMessage[]> {
	let lastUserIdx = -1;
	for (let i = messages.length - 1; i >= 0; i -= 1) {
		if (messages[i]?.role === "user") {
			lastUserIdx = i;
			break;
		}
	}
	if (lastUserIdx < 0) {
		return [...messages];
	}

	const allowedPrefix = workspaceId
		? `workspaces/${workspaceId}/chat-attachments/${sessionId}/`
		: `chat-attachments/${sessionId}/`;
	const targetMsg = messages[lastUserIdx];
	if (!targetMsg || !SAFE_SEGMENT_RE.test(sessionId)) return [...messages];
	if (workspaceId !== undefined && !SAFE_SEGMENT_RE.test(workspaceId)) return [...messages];

	const extraParts: UIMessage["parts"] = [];
	let binaryBytesUsed = 0;

	for (const part of targetMsg.parts) {
		if (part.type !== "text" || !part.text) continue;
		const matches = part.text.matchAll(ATTACHMENT_MARKER_GLOBAL_RE);
		for (const match of matches) {
			const filename = (match[1] ?? "attachment").trim();
			const mimeType = (match[2] ?? "").trim().toLocaleLowerCase("en-US");
			const r2Key = (match[4] ?? "").trim();

			if (!r2Key.startsWith(allowedPrefix)) continue;
			const fileId = r2Key.slice(allowedPrefix.length);
			if (!SAFE_SEGMENT_RE.test(fileId)) continue;

			const obj = await bucket.get(r2Key);
			if (!obj) continue;

			if (TEXT_ATTACHMENT_MIMES.has(mimeType)) {
				const rawText = await obj.text();
				const snippet =
					rawText.length > MAX_TEXT_ATTACHMENT_CHARS
						? `${rawText.slice(0, MAX_TEXT_ATTACHMENT_CHARS)}\n[…truncated…]`
						: rawText;
				extraParts.push({
					type: "text",
					text: `[Attached file content: ${filename}]\n${snippet}`,
				});
			} else if (BINARY_MULTIMODAL_MIMES.has(mimeType)) {
				const buf = await obj.arrayBuffer();
				if (binaryBytesUsed + buf.byteLength > MAX_TURN_BINARY_BYTES) {
					extraParts.push({
						type: "text",
						text: `[Attachment "${filename}" omitted from inline context due to per-turn binary budget (4 MiB). It remains stored at ${r2Key} for Knowledge Hub ingestion.]`,
					});
					continue;
				}
				binaryBytesUsed += buf.byteLength;
				const base64 = uint8ToBase64(new Uint8Array(buf));
				extraParts.push({
					type: "file",
					mediaType: mimeType,
					filename,
					url: `data:${mimeType};base64,${base64}`,
				});
			} else {
				extraParts.push({
					type: "text",
					text: `[Office attachment "${filename}" (${mimeType || "binary"}) is stored at ${r2Key}. Inline binary preview is not available in this turn; suggest ingesting DOCX/XLSX into Knowledge Hub if supported.]`,
				});
			}
		}
	}

	if (extraParts.length === 0) {
		return [...messages];
	}

	return messages.map((msg, idx) =>
		idx === lastUserIdx ? { ...msg, parts: [...msg.parts, ...extraParts] } : msg,
	);
}
