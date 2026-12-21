import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import {
	CreateMemoryInputSchema,
	KbDocumentStatusSchema,
	KbMemoryKindSchema,
	KbMemoryStatusSchema,
	KbSearchRequestSchema,
	ResolveConflictInputSchema,
	UpdateMemoryInputSchema,
} from "../../shared/schemas";
import type { KbIngestEvent } from "../../shared/types";
import { hybridSearchKnowledge } from "../kb/retrieval";
import {
	createDocumentUpload,
	createKbServiceDeps,
	deleteDocument,
	deleteMemory,
	getDocumentFile,
	getDocumentWithChunks,
	KbServiceError,
	listDocuments,
	listMemories,
	resolveMemoryConflict,
	saveMemory,
	undoKbAuditAction,
	updateMemory,
	validateUploadFile,
} from "../kb/service";
import { checkUploadBurstLimits, jsonRateLimitResponse } from "../security/rate-limit";
import type { WorkerAppEnv } from "./session";

export const kbRoutes = new Hono<WorkerAppEnv>();

function readLocaleCookie(cookieHeader: string | undefined): "en" | "tr" {
	if (!cookieHeader) return "en";
	const match = /(?:^|;\s*)PARAGLIDE_LOCALE=(en|tr)(?:;|$)/.exec(cookieHeader);
	return match?.[1] === "tr" ? "tr" : "en";
}

function handleKbError(
	c: {
		json: (body: unknown, status?: 400 | 404 | 409 | 429 | 500 | 503) => Response;
		header: (name: string, value: string) => void;
	},
	err: unknown,
): Response {
	if (err instanceof KbServiceError) {
		if (err.status === 429) {
			c.header("Retry-After", "60");
			return c.json({ ok: false, error: err.code, retryAfterSec: 60 }, 429);
		}
		return c.json({ ok: false, error: err.code }, err.status);
	}
	return c.json({ ok: false, error: "internal_error" }, 500);
}

function mapStepName(stepName: string | undefined): KbIngestEvent["step"] {
	if (!stepName) return undefined;
	if (stepName.startsWith("extract")) return "extract";
	if (stepName.startsWith("chunk")) return "chunk";
	if (stepName.startsWith("embed")) return "embed";
	if (stepName.startsWith("finalize")) return "finalize";
	return undefined;
}

// --- Documents ---

kbRoutes.get("/documents", async (c) => {
	const statusParam = c.req.query("status");
	const q = c.req.query("q") || undefined;
	const statusParsed = statusParam ? KbDocumentStatusSchema.safeParse(statusParam) : null;
	if (statusParsed && !statusParsed.success) {
		return c.json({ ok: false, error: "invalid_status_filter" }, 400);
	}
	const documents = await listDocuments(
		c.env.DB,
		{
			status: statusParsed?.success ? statusParsed.data : undefined,
			q,
		},
		c.get("workspaceId"),
	);
	return c.json({ documents });
});

kbRoutes.post("/documents", async (c) => {
	const workspaceId = c.get("workspaceId");
	const clientIp = c.get("clientIp");
	const rl = await checkUploadBurstLimits(c.env, workspaceId, clientIp);
	if (!rl.allowed) {
		return jsonRateLimitResponse(rl.retryAfterSec ?? 60);
	}

	const form = await c.req.formData().catch(() => null);
	if (!form) {
		return c.json({ ok: false, error: "invalid_multipart" }, 400);
	}
	const file = form.get("file");
	if (!(file instanceof File)) {
		return c.json({ ok: false, error: "KB_MISSING_FILE" }, 400);
	}
	const titleRaw = form.get("title");
	const docFamilyRaw = form.get("docFamilyId");
	const locale = readLocaleCookie(c.req.header("cookie"));
	try {
		validateUploadFile(file.name, file.size);
		const bytes = await file.arrayBuffer();
		const result = await createDocumentUpload(createKbServiceDeps(c.env), {
			filename: file.name,
			mimeType: file.type || "application/octet-stream",
			bytes,
			title: typeof titleRaw === "string" ? titleRaw : undefined,
			docFamilyId: typeof docFamilyRaw === "string" ? docFamilyRaw : undefined,
			locale,
			workspaceId,
		});
		return c.json(result, result.duplicate ? 200 : 201);
	} catch (err) {
		return handleKbError(c, err);
	}
});

kbRoutes.get("/documents/:id", async (c) => {
	const found = await getDocumentWithChunks(c.env.DB, c.req.param("id"), c.get("workspaceId"));
	if (!found) {
		return c.json({ ok: false, error: "kb_document_not_found" }, 404);
	}
	return c.json(found);
});

kbRoutes.get("/documents/:id/file", async (c) => {
	const found = await getDocumentFile(
		{ db: c.env.DB, bucket: c.env.KB_BUCKET },
		c.req.param("id"),
		c.get("workspaceId"),
	);
	if (!found) {
		return c.json({ ok: false, error: "kb_document_not_found" }, 404);
	}
	const headers = new Headers();
	found.object.writeHttpMetadata(headers);
	headers.set("X-Content-Type-Options", "nosniff");
	const asciiFallback = found.document.filename.replace(/[^\x20-\x7E]+/g, "_").replace(/"/g, "");
	headers.set(
		"Content-Disposition",
		`attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(found.document.filename)}`,
	);
	return new Response(found.object.body, { headers });
});

kbRoutes.delete("/documents/:id", async (c) => {
	try {
		const result = await deleteDocument(
			createKbServiceDeps(c.env),
			c.req.param("id"),
			new Date(),
			c.get("workspaceId"),
		);
		return c.json(result);
	} catch (err) {
		return handleKbError(c, err);
	}
});

// --- Honest SSE Ingestion Stream (WorkflowInstance.subscribe()) ---

kbRoutes.get("/ingest/:workflowId/events", async (c) => {
	const workflowId = c.req.param("workflowId");
	const workspaceId = c.get("workspaceId");
	const owned = await c.env.DB.prepare(
		"SELECT id FROM kb_documents WHERE workflow_id = ? AND workspace_id = ?",
	)
		.bind(workflowId, workspaceId)
		.first<{ id: string }>();
	if (!owned) {
		return c.json({ ok: false, error: "kb_document_not_found" }, 404);
	}

	const lastEventIdRaw = c.req.header("last-event-id");
	const cursor = lastEventIdRaw && /^\d+$/.test(lastEventIdRaw) ? Number(lastEventIdRaw) : 0;

	return streamSSE(c, async (stream) => {
		let subscription: WorkflowInstanceSubscription | null = null;
		let disposed = false;
		let aborted = false;
		const dispose = () => {
			aborted = true;
			if (disposed || !subscription) return;
			disposed = true;
			try {
				subscription[Symbol.dispose]();
			} catch {
				// already disposed
			}
		};

		stream.onAbort(dispose);

		try {
			const instance = await c.env.KB_INGEST_WORKFLOW.get(workflowId);
			if (aborted) return;
			subscription = await instance.subscribe({
				cursor,
				filter: [
					"step_started",
					"step_completed",
					"step_errored",
					"workflow_completed",
					"workflow_errored",
					"workflow_terminated",
				],
			});
			if (aborted) {
				dispose();
				return;
			}

			while (!aborted) {
				const next = await subscription.next();
				if (next.done || aborted) break;
				const ev = next.value;
				const step = "stepName" in ev ? mapStepName(ev.stepName) : undefined;
				const payload: KbIngestEvent = {
					type: ev.type as KbIngestEvent["type"],
					step,
					eventId: ev.eventId,
					errorCode:
						ev.type === "workflow_errored" ? ev.error?.name || "KB_INGEST_FAILED" : undefined,
				};
				await stream.writeSSE({
					id: String(ev.eventId),
					event: ev.type,
					data: JSON.stringify(payload),
				});
				if (
					ev.type === "workflow_completed" ||
					ev.type === "workflow_errored" ||
					ev.type === "workflow_terminated"
				) {
					break;
				}
			}
		} catch {
			await stream.writeSSE({
				event: "workflow_errored",
				data: JSON.stringify({
					type: "workflow_errored",
					eventId: cursor,
					errorCode: "KB_STREAM_UNAVAILABLE",
				} satisfies KbIngestEvent),
			});
		} finally {
			dispose();
		}
	});
});

// --- Memories ---

kbRoutes.get("/memories", async (c) => {
	const statusParam = c.req.query("status");
	const kindParam = c.req.query("kind");
	const q = c.req.query("q") || undefined;

	const statusParsed = statusParam ? KbMemoryStatusSchema.safeParse(statusParam) : null;
	if (statusParsed && !statusParsed.success) {
		return c.json({ ok: false, error: "invalid_status_filter" }, 400);
	}
	const kindParsed = kindParam ? KbMemoryKindSchema.safeParse(kindParam) : null;
	if (kindParsed && !kindParsed.success) {
		return c.json({ ok: false, error: "invalid_kind_filter" }, 400);
	}

	const memories = await listMemories(
		c.env.DB,
		{
			status: statusParsed?.success ? statusParsed.data : undefined,
			kind: kindParsed?.success ? kindParsed.data : undefined,
			q,
		},
		c.get("workspaceId"),
	);
	return c.json({ memories });
});

kbRoutes.post("/memories", async (c) => {
	const raw = await c.req.json().catch(() => null);
	const parsed = CreateMemoryInputSchema.safeParse(raw);
	if (!parsed.success) {
		return c.json({ ok: false, error: "invalid_body" }, 400);
	}
	try {
		const result = await saveMemory(createKbServiceDeps(c.env), {
			...parsed.data,
			workspaceId: c.get("workspaceId"),
		});
		return c.json(result, result.outcome === "NOOP" ? 200 : 201);
	} catch (err) {
		return handleKbError(c, err);
	}
});

kbRoutes.patch("/memories/:id", async (c) => {
	const raw = await c.req.json().catch(() => null);
	const parsed = UpdateMemoryInputSchema.safeParse(raw);
	if (!parsed.success) {
		return c.json({ ok: false, error: "invalid_body" }, 400);
	}
	try {
		const result = await updateMemory(
			createKbServiceDeps(c.env),
			c.req.param("id"),
			parsed.data,
			new Date(),
			c.get("workspaceId"),
		);
		return c.json(result);
	} catch (err) {
		return handleKbError(c, err);
	}
});

kbRoutes.post("/memories/:id/resolve-conflict", async (c) => {
	const raw = await c.req.json().catch(() => null);
	const parsed = ResolveConflictInputSchema.safeParse(raw);
	if (!parsed.success) {
		return c.json({ ok: false, error: "invalid_body" }, 400);
	}
	try {
		const result = await resolveMemoryConflict(
			createKbServiceDeps(c.env),
			c.req.param("id"),
			parsed.data.resolution,
			new Date(),
			c.get("workspaceId"),
		);
		return c.json(result);
	} catch (err) {
		return handleKbError(c, err);
	}
});

kbRoutes.delete("/memories/:id", async (c) => {
	try {
		const result = await deleteMemory(
			createKbServiceDeps(c.env),
			c.req.param("id"),
			new Date(),
			c.get("workspaceId"),
		);
		return c.json(result);
	} catch (err) {
		return handleKbError(c, err);
	}
});

// --- Undo & Hybrid Search ---

kbRoutes.post("/undo/:auditId", async (c) => {
	try {
		const result = await undoKbAuditAction(
			createKbServiceDeps(c.env),
			c.req.param("auditId"),
			new Date(),
			c.get("workspaceId"),
		);
		return c.json(result);
	} catch (err) {
		return handleKbError(c, err);
	}
});

kbRoutes.post("/search", async (c) => {
	const raw = await c.req.json().catch(() => null);
	const parsed = KbSearchRequestSchema.safeParse(raw);
	if (!parsed.success) {
		return c.json({ ok: false, error: "invalid_body" }, 400);
	}
	try {
		const result = await hybridSearchKnowledge(
			{
				db: c.env.DB,
				ai: c.env.AI,
				docsIndex: c.env.KB_DOCS_INDEX,
				memoriesIndex: c.env.KB_MEMORIES_INDEX,
			},
			{ ...parsed.data, workspaceId: c.get("workspaceId") },
		);
		return c.json(result);
	} catch (err) {
		return handleKbError(c, err);
	}
});
