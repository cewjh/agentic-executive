import { Hono } from "hono";
import { MAX_KB_RICH_BYTES, MAX_KB_TEXT_PDF_BYTES } from "../../shared/constants";
import type { ChatAttachmentRef } from "../../shared/types";

export const chatAttachmentsRoutes = new Hono<{ Bindings: Env }>();

const EXT_TO_CANONICAL_MIME: Record<string, string> = {
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".pdf": "application/pdf",
	".txt": "text/plain",
	".md": "text/markdown",
	".csv": "text/csv",
	".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

const ALLOWED_CLIENT_MIMES_BY_EXT: Record<string, ReadonlySet<string>> = {
	".png": new Set(["image/png"]),
	".jpg": new Set(["image/jpeg", "image/jpg"]),
	".jpeg": new Set(["image/jpeg", "image/jpg"]),
	".webp": new Set(["image/webp"]),
	".pdf": new Set(["application/pdf"]),
	".txt": new Set(["text/plain"]),
	".md": new Set(["text/markdown", "text/plain", "text/x-markdown"]),
	".csv": new Set(["text/csv", "text/plain", "application/vnd.ms-excel"]),
	".docx": new Set([
		"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
		"application/octet-stream",
	]),
	".xlsx": new Set([
		"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
		"application/octet-stream",
	]),
	".pptx": new Set([
		"application/vnd.openxmlformats-officedocument.presentationml.presentation",
		"application/octet-stream",
	]),
};

const TEXT_OR_PDF_EXTENSIONS = new Set([".pdf", ".txt", ".md"]);
const SAFE_SEGMENT_RE = /^[a-zA-Z0-9_-]{1,64}$/;

function getExt(filename: string): string {
	const clean = filename.trim().toLocaleLowerCase("en-US");
	const dot = clean.lastIndexOf(".");
	return dot >= 0 ? clean.slice(dot) : "";
}

function validateAttachment(
	filename: string,
	sizeBytes: number,
	clientMime: string,
): { error?: string; canonicalMime?: string } {
	const ext = getExt(filename);
	const canonicalMime = EXT_TO_CANONICAL_MIME[ext];
	if (!ext || !canonicalMime) {
		return { error: "ATTACHMENT_UNSUPPORTED_FORMAT" };
	}
	const normalizedMime = clientMime.split(";")[0]?.trim().toLocaleLowerCase("en-US") ?? "";
	const allowedMimes = ALLOWED_CLIENT_MIMES_BY_EXT[ext];
	if (
		normalizedMime &&
		normalizedMime !== "application/octet-stream" &&
		allowedMimes &&
		!allowedMimes.has(normalizedMime)
	) {
		return { error: "ATTACHMENT_UNSUPPORTED_FORMAT" };
	}
	if (sizeBytes <= 0) {
		return { error: "ATTACHMENT_EMPTY" };
	}
	const maxBytes = TEXT_OR_PDF_EXTENSIONS.has(ext) ? MAX_KB_TEXT_PDF_BYTES : MAX_KB_RICH_BYTES;
	if (sizeBytes > maxBytes) {
		return { error: "ATTACHMENT_TOO_LARGE" };
	}
	return { canonicalMime };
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

	const check = validateAttachment(file.name, file.size, file.type);
	if (check.error || !check.canonicalMime) {
		return c.json({ ok: false, error: check.error ?? "ATTACHMENT_UNSUPPORTED_FORMAT" }, 400);
	}

	const safeName = file.name.replace(/[^\p{L}\p{N}._ -]+/gu, "_").trim() || "attachment";
	const fileId = `att-${crypto.randomUUID().slice(0, 12)}`;
	const r2Key = `chat-attachments/${sessionId}/${fileId}`;
	// Always store the server-derived canonical MIME (never trust attacker-supplied Content-Type)
	const mimeType = check.canonicalMime;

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
	const rawName = obj.customMetadata?.filename ?? fileId;
	const asciiFallback = rawName.replace(/[^\x20-\x7E]+/g, "_").replace(/"/g, "");
	headers.set("X-Content-Type-Options", "nosniff");
	headers.set("Cache-Control", "private, max-age=3600");
	headers.set(
		"Content-Disposition",
		`attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(rawName)}`,
	);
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
