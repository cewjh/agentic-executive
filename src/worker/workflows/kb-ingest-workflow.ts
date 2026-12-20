import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import type { AppEnv } from "../env";
import { chunkMarkdown } from "../kb/chunker";
import { embedDocumentChunks } from "../kb/embeddings";
import { deleteByIdsBatched, isPlainTextExtension } from "../kb/service";
import { generateDocumentSummary } from "../kb/summarizer";

export interface KbIngestPayload {
	documentId: string;
	r2Key: string;
	filename: string;
	mimeType: string;
	title: string;
	locale: "en" | "tr";
}

const EMBED_BATCH_SIZE = 30;

/**
 * Durable KnowledgeIngestWorkflow (Plan 005 §5.2):
 * Each step resets the Workers Free 10ms CPU budget.
 * - Guards against in-flight delete/supersede race by checking status === 'indexing'
 * - Supersedes older active versions of the same doc_family_id ONLY inside finalize-document
 */
export class KnowledgeIngestWorkflow extends WorkflowEntrypoint<AppEnv, KbIngestPayload> {
	override async run(event: WorkflowEvent<KbIngestPayload>, step: WorkflowStep) {
		const { documentId, r2Key, filename, mimeType, title } = event.payload;

		try {
			const markdown = await step.do("extract-markdown", async () => {
				const obj = await this.env.KB_BUCKET.get(r2Key);
				if (!obj) {
					throw new Error("KB_R2_OBJECT_MISSING");
				}
				if (isPlainTextExtension(filename)) {
					return await obj.text();
				}
				const buf = await obj.arrayBuffer();
				const blob = new Blob([buf], { type: mimeType || "application/octet-stream" });
				const converted = await this.env.AI.toMarkdown([{ name: filename, blob }]);
				const first = converted[0];
				if (!first || first.format === "error") {
					throw new Error("KB_MARKDOWN_CONVERSION_FAILED");
				}
				return first.data;
			});

			const chunks = await step.do("chunk-content", async () => {
				return chunkMarkdown(markdown, {
					minTokens: 300,
					targetTokens: 450,
					maxTokens: 600,
					overlapTokens: 60,
				});
			});

			const summary = await step.do("summarize-document", async () => {
				const headings = chunks
					.map((c) => c.heading)
					.filter((h): h is string => Boolean(h?.trim()));
				return generateDocumentSummary(this.env, {
					title,
					markdown,
					headings,
					locale: event.payload.locale,
				});
			});

			let totalChunks = 0;
			const writtenChunkIds: string[] = [];

			for (let b = 0; b < chunks.length; b += EMBED_BATCH_SIZE) {
				const batchIndex = Math.floor(b / EMBED_BATCH_SIZE);
				const slice = chunks.slice(b, b + EMBED_BATCH_SIZE);
				const inserted = await step.do(`embed-and-upsert-batch-${batchIndex}`, async () => {
					const statusRow = await this.env.DB.prepare(
						"SELECT status FROM kb_documents WHERE id = ?",
					)
						.bind(documentId)
						.first<{ status: string }>();
					if (statusRow?.status !== "indexing") {
						return 0;
					}

					const vectors = await embedDocumentChunks(
						this.env.AI,
						title,
						slice.map((c) => c.content),
					);
					const ts = new Date().toISOString();
					const vectorPayload = slice.map((c, idx) => ({
						id: `${documentId}:${c.chunkIndex}`,
						values: vectors[idx] ?? [],
					}));

					await this.env.KB_DOCS_INDEX.upsert(vectorPayload);

					const stmts: D1PreparedStatement[] = [];
					for (const c of slice) {
						const chunkId = `${documentId}:${c.chunkIndex}`;
						stmts.push(
							this.env.DB.prepare(
								`INSERT INTO kb_document_chunks (id, document_id, chunk_index, content, heading, token_estimate, status, created_at)
								 VALUES (?, ?, ?, ?, ?, ?, 'active', ?)
								 ON CONFLICT(id) DO UPDATE SET content = excluded.content, heading = excluded.heading, token_estimate = excluded.token_estimate, status = 'active'`,
							).bind(chunkId, documentId, c.chunkIndex, c.content, c.heading, c.tokenEstimate, ts),
							this.env.DB.prepare("DELETE FROM kb_document_chunks_fts WHERE chunk_id = ?").bind(
								chunkId,
							),
							this.env.DB.prepare(
								"INSERT INTO kb_document_chunks_fts (chunk_id, content, heading) VALUES (?, ?, ?)",
							).bind(chunkId, c.content, c.heading ?? ""),
						);
					}
					await this.env.DB.batch(stmts);
					return slice.length;
				});
				if (inserted === 0) {
					if (writtenChunkIds.length > 0) {
						await deleteByIdsBatched(this.env.KB_DOCS_INDEX, writtenChunkIds);
					}
					return { documentId, status: "cancelled", chunkCount: 0 };
				}
				for (const c of slice) {
					writtenChunkIds.push(`${documentId}:${c.chunkIndex}`);
				}
				totalChunks += inserted;
			}

			const finalized = await step.do("finalize-document", async () => {
				const ts = new Date().toISOString();
				const res = await this.env.DB.prepare(
					"UPDATE kb_documents SET status = 'active', chunk_count = ?, summary = ?, error_code = NULL, updated_at = ? WHERE id = ? AND status = 'indexing'",
				)
					.bind(totalChunks, summary, ts, documentId)
					.run();

				if (res.meta.changes === 0) {
					// Deleted or superseded while indexing -> clean up newly written vectors/chunks
					const cleanupStmts: D1PreparedStatement[] = [
						this.env.DB.prepare(
							"UPDATE kb_document_chunks SET status = 'deleted' WHERE document_id = ?",
						).bind(documentId),
					];
					for (const cid of writtenChunkIds) {
						cleanupStmts.push(
							this.env.DB.prepare("DELETE FROM kb_document_chunks_fts WHERE chunk_id = ?").bind(
								cid,
							),
						);
					}
					await this.env.DB.batch(cleanupStmts);
					await deleteByIdsBatched(this.env.KB_DOCS_INDEX, writtenChunkIds);
					return false;
				}

				// Supersede older active versions of the same doc_family_id ONLY after new version succeeds
				const currentDoc = await this.env.DB.prepare(
					"SELECT doc_family_id FROM kb_documents WHERE id = ?",
				)
					.bind(documentId)
					.first<{ doc_family_id: string }>();
				if (currentDoc) {
					const older = await this.env.DB.prepare(
						"SELECT id FROM kb_documents WHERE doc_family_id = ? AND id != ? AND status = 'active' LIMIT 20",
					)
						.bind(currentDoc.doc_family_id, documentId)
						.all<{ id: string }>();
					if (older.results.length > 0) {
						const oldChunkIds: string[] = [];
						const stmts: D1PreparedStatement[] = [];
						for (const oldDoc of older.results) {
							const oldChunks = await this.env.DB.prepare(
								"SELECT id FROM kb_document_chunks WHERE document_id = ? LIMIT 1000",
							)
								.bind(oldDoc.id)
								.all<{ id: string }>();
							for (const ch of oldChunks.results) {
								oldChunkIds.push(ch.id);
								stmts.push(
									this.env.DB.prepare("DELETE FROM kb_document_chunks_fts WHERE chunk_id = ?").bind(
										ch.id,
									),
								);
							}
							stmts.push(
								this.env.DB.prepare(
									"UPDATE kb_document_chunks SET status = 'superseded' WHERE document_id = ?",
								).bind(oldDoc.id),
								this.env.DB.prepare(
									"UPDATE kb_documents SET status = 'superseded', updated_at = ? WHERE id = ?",
								).bind(ts, oldDoc.id),
							);
						}
						await this.env.DB.batch(stmts);
						await deleteByIdsBatched(this.env.KB_DOCS_INDEX, oldChunkIds);
					}
				}
				return true;
			});

			return {
				documentId,
				status: finalized ? "active" : "cancelled",
				chunkCount: finalized ? totalChunks : 0,
			};
		} catch (err) {
			const errorCode =
				err instanceof Error && err.message.startsWith("KB_") ? err.message : "KB_INGEST_FAILED";
			await step.do("mark-failed", async () => {
				const ts = new Date().toISOString();
				await this.env.DB.prepare(
					"UPDATE kb_documents SET status = 'failed', error_code = ?, updated_at = ? WHERE id = ? AND status = 'indexing'",
				)
					.bind(errorCode, ts, documentId)
					.run();
			});
			throw err;
		}
	}
}
