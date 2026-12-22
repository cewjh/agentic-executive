import { type ToolSet, tool } from "ai";
import { z } from "zod";
import { DEFAULT_WORKSPACE_ID, type Locale } from "../../../shared/constants";
import { KbMemoryKindSchema } from "../../../shared/schemas";
import type { ReplyLanguageMode } from "../../../shared/types";
import type { AppEnv } from "../../env";
import { hybridSearchKnowledge } from "../../kb/retrieval";
import {
	createDocumentUpload,
	createKbServiceDeps,
	deleteDocument,
	deleteMemory,
	saveMemory,
} from "../../kb/service";
import { isSafeSegment } from "../../security/guards";
import { checkUploadBurstLimits } from "../../security/rate-limit";
import { buildPostRagLanguageAnchor } from "../prompts";

export function createKbTools(
	env: AppEnv,
	locale: Locale,
	replyLanguageMode: ReplyLanguageMode = "auto",
	sessionId?: string,
	workspaceId: string = DEFAULT_WORKSPACE_ID,
	clientIp?: string,
): ToolSet {
	const deps = createKbServiceDeps(env);

	return {
		kb_search: tool({
			description:
				"Hybrid semantic (embeddinggemma-2 768d) + D1 FTS5 search over active Knowledge Hub documents and memories (facts, episodes, rules, preferences). Use when the user's question may depend on uploaded documents or saved personal/organization knowledge.",
			inputSchema: z.object({
				query: z
					.string()
					.min(1)
					.max(2000)
					.describe(
						"Concise search query rewritten into key terms, entities, or concepts (avoid raw conversational filler).",
					),
				topKDocs: z
					.number()
					.int()
					.min(1)
					.max(12)
					.optional()
					.describe("Maximum active document chunks to return (default 8)."),
				topKMemories: z
					.number()
					.int()
					.min(1)
					.max(10)
					.optional()
					.describe("Maximum active memories to return (default 5)."),
			}),
			execute: async ({ query, topKDocs, topKMemories }) => {
				const result = await hybridSearchKnowledge(
					{
						db: env.DB,
						ai: env.AI,
						docsIndex: env.KB_DOCS_INDEX,
						memoriesIndex: env.KB_MEMORIES_INDEX,
					},
					{ query, workspaceId, topKDocs, topKMemories },
				);
				return {
					...result,
					languageAnchor: buildPostRagLanguageAnchor(locale, replyLanguageMode),
				};
			},
		}),

		kb_save_memory: tool({
			description:
				"Save a durable fact, preference, rule, or episode into Knowledge Hub memories using 4-step conflict detection (NOOP/ADD/SUPERSEDE/CONFLICT).",
			inputSchema: z.object({
				kind: KbMemoryKindSchema.default("fact"),
				content: z.string().min(1).max(2000),
				source: z.string().min(1).max(120).default("chat"),
			}),
			execute: async (input) => {
				const res = await saveMemory(deps, { ...input, workspaceId });
				return { ...res, undoScope: "kb" as const };
			},
		}),

		kb_delete_item: tool({
			description:
				"Soft-delete a Knowledge Hub memory or document with immediate zero-zombie removal. Call directly — document deletion automatically opens a UI confirmation card.",
			inputSchema: z.object({
				itemType: z.enum(["document", "memory"]),
				id: z.string().min(1),
			}),
			execute: async ({ itemType, id }) => {
				if (itemType === "document") {
					const res = await deleteDocument(deps, id, new Date(), workspaceId);
					return { deleted: true, itemType, id, ...res, undoScope: "kb" as const };
				}
				const res = await deleteMemory(deps, id, new Date(), workspaceId);
				return { deleted: true, itemType, id, ...res, undoScope: "kb" as const };
			},
		}),

		kb_ingest_attachment: tool({
			description:
				"Start the durable KnowledgeIngestWorkflow for an uploaded R2 chat attachment (returns workflowId immediately for live SSE progress).",
			inputSchema: z.object({
				r2Key: z.string().min(1),
				filename: z.string().min(1),
				mimeType: z.string().min(1),
				title: z.string().min(1).max(200).optional(),
			}),
			execute: async ({ r2Key, filename, mimeType, title }) => {
				if (!sessionId || !isSafeSegment(sessionId) || sessionId === "default-thread") {
					throw new Error("ATTACHMENT_FORBIDDEN");
				}
				const expectedPrefix = `workspaces/${workspaceId}/chat-attachments/${sessionId}/`;
				if (!r2Key.startsWith(expectedPrefix)) {
					throw new Error("ATTACHMENT_FORBIDDEN");
				}
				const fileId = r2Key.slice(expectedPrefix.length);
				if (!isSafeSegment(fileId)) {
					throw new Error("ATTACHMENT_FORBIDDEN");
				}
				const rl = await checkUploadBurstLimits(env, workspaceId, clientIp ?? "unknown");
				if (!rl.allowed) {
					throw new Error("RATE_LIMITED");
				}
				const obj = await env.KB_BUCKET.get(r2Key);
				if (!obj) {
					throw new Error("ATTACHMENT_NOT_FOUND");
				}
				const verifiedFilename = obj.customMetadata?.filename || filename;
				const verifiedMime = obj.httpMetadata?.contentType || mimeType;
				const bytes = await obj.arrayBuffer();
				const upload = await createDocumentUpload(deps, {
					filename: verifiedFilename,
					mimeType: verifiedMime,
					bytes,
					title,
					locale,
					workspaceId,
				});
				return upload;
			},
		}),
	};
}
