import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import type { AppEnv } from "../env";
import { chunkMarkdown } from "../kb/chunker";
import { embedDocumentChunks } from "../kb/embeddings";
import { isPlainTextExtension } from "../kb/service";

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
 * - extract-markdown: R2 read -> UTF-8 decode (.md/.txt) or env.AI.toMarkdown()
 * - chunk-content: O(n) heading-aware chunker (300-600 tokens)
 * - embed-and-upsert-batch-${b}: embeddinggemma-2 (768d) -> Vectorize + D1 + FTS5 batch
 * - finalize-document: mark kb_documents.status = 'active' and chunk_count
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

			let totalChunks = 0;
			for (let b = 0; b < chunks.length; b += EMBED_BATCH_SIZE) {
				const batchIndex = Math.floor(b / EMBED_BATCH_SIZE);
				const slice = chunks.slice(b, b + EMBED_BATCH_SIZE);
				const inserted = await step.do(`embed-and-upsert-batch-${batchIndex}`, async () => {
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
				totalChunks += inserted;
			}

			await step.do("finalize-document", async () => {
				const ts = new Date().toISOString();
				await this.env.DB.prepare(
					"UPDATE kb_documents SET status = 'active', chunk_count = ?, error_code = NULL, updated_at = ? WHERE id = ?",
				)
					.bind(totalChunks, ts, documentId)
					.run();
			});

			return { documentId, status: "active", chunkCount: totalChunks };
		} catch (err) {
			const errorCode =
				err instanceof Error && err.message.startsWith("KB_") ? err.message : "KB_INGEST_FAILED";
			await step.do("mark-failed", async () => {
				const ts = new Date().toISOString();
				await this.env.DB.prepare(
					"UPDATE kb_documents SET status = 'failed', error_code = ?, updated_at = ? WHERE id = ?",
				)
					.bind(errorCode, ts, documentId)
					.run();
			});
			throw err;
		}
	}
}
