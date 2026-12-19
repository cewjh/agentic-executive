import { Hono } from "hono";
import { MAX_KB_RICH_BYTES, MAX_KB_TEXT_PDF_BYTES } from "../../shared/constants";
import type { ChatAttachmentRef } from "../../shared/types";

export const chatAttachmentsRoutes = new Hono<{ Bindings: Env }>();

const ALLOWED_EXTENSIONS = new Set([
	".png",
	".jpg",
	".jpeg",
	".webp",
	".pdf",
	".txt",
	".md",
	".docx",
	".xlsx",
	".csv",
	".pptx",
]);

const TEXT_OR_PDF_EXTENSIONS = new Set([".pdf", ".txt", ".md"]);
const SAFE_SEGMENT_RE = /^[a-zA-Z0-9_-]{1,64}$/;

function getExt(filename: string): string {
	const clean = filename.trim().toLocaleLowerCase("en-US");
	const dot = clean.lastIndexOf(".");
	return dot >= 0 ? clean.slice(dot) : "";
}

function validateAttachment(filename: string, sizeBytes: number): { error?: string } {
	const ext = getExt(filename);
	if (!ext || !ALLOWED_EXTENSIONS.has(ext)) {
		return { error: "ATTACHMENT_UNSUPPORTED_FORMAT" };
	}
	if (sizeBytes <= 0) {
		return { error: "ATTACHMENT_EMPTY" };
	}
	const maxBytes = TEXT_OR_PDF_EXTENSIONS.has(ext) ? MAX_KB_TEXT_PDF_BYTES : MAX_KB_RICH_BYTES;
	if (sizeBytes > maxBytes) {
		return { error: "ATTACHMENT_TOO_LARGE" };
	}
	return {};
}

chatAttachmentsRoutes.post("/", async (c) => {
	const form = await c.req.formData().catch(() => null);
	if (!form) {
		return c.json({ ok: false, error: "invalid_multipart" }, 400);
	}
	const sessionIdRaw = form.get("sessionId");
	const file = form.get("file");
	const sessionId = typeof sessionIdRaw === "string" ? sessionIdRaw.trim() : "";
	if (!SAFE_SEGMENT_RE.test(sessionId)) {
		return c.json({ ok: false, error: "invalid_session_id" }, 400);
	}
	if (!(file instanceof File)) {
		return c.json({ ok: false, error: "missing_file" }, 400);
	}

	const check = validateAttachment(file.name, file.size);
	if (check.error) {
		return c.json({ ok: false, error: check.error }, 400);
	}

	const safeName = file.name.replace(/[^\p{L}\p{N}._ -]+/gu, "_").trim() || "attachment";
	const fileId = `att-${crypto.randomUUID().slice(0, 12)}`;
	const r2Key = `chat-attachments/${sessionId}/${fileId}`;
	const mimeType = file.type || "application/octet-stream";

	const bytes = await file.arrayBuffer();
	await c.env.KB_BUCKET.put(r2Key, bytes, {
		httpMetadata: { contentType: mimeType },
		customMetadata: { filename: safeName },
	});

	const ref: ChatAttachmentRef = {
		fileId,
		r2Key,
		filename: safeName,
		mimeType,
		sizeBytes: bytes.byteLength,
	};
	return c.json(ref, 201);
});

chatAttachmentsRoutes.get("/:sessionId/:fileId", async (c) => {
	const sessionId = c.req.param("sessionId");
	const fileId = c.req.param("fileId");
	if (!SAFE_SEGMENT_RE.test(sessionId) || !SAFE_SEGMENT_RE.test(fileId)) {
		return c.json({ ok: false, error: "invalid_attachment_id" }, 400);
	}
	const r2Key = `chat-attachments/${sessionId}/${fileId}`;
	const obj = await c.env.KB_BUCKET.get(r2Key);
	if (!obj) {
		return c.json({ ok: false, error: "attachment_not_found" }, 404);
	}
	const headers = new Headers();
	obj.writeHttpMetadata(headers);
	headers.set("X-Content-Type-Options", "nosniff");
	headers.set("Cache-Control", "private, max-age=3600");
	return new Response(obj.body, { headers });
});

chatAttachmentsRoutes.delete("/:sessionId/:fileId", async (c) => {
	const sessionId = c.req.param("sessionId");
	const fileId = c.req.param("fileId");
	if (!SAFE_SEGMENT_RE.test(sessionId) || !SAFE_SEGMENT_RE.test(fileId)) {
		return c.json({ ok: false, error: "invalid_attachment_id" }, 400);
	}
	const r2Key = `chat-attachments/${sessionId}/${fileId}`;
	await c.env.KB_BUCKET.delete(r2Key);
	return c.json({ ok: true, fileId });
});
