import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from "../../shared/constants";

const MAX_EMBED_BATCH_SIZE = 40;

export interface EmbeddingRunner {
	run(model: string, input: unknown): Promise<unknown>;
}

/** Mandatory asymmetric prefix for kb-docs query vectors (Invariant #1). */
export function formatDocQuery(query: string): string {
	return `task: search result | query: ${query.trim()}`;
}

/** Mandatory asymmetric prefix for kb-docs document chunk vectors (Invariant #1). */
export function formatDocChunk(title: string | null | undefined, chunk: string): string {
	const cleanTitle = title?.trim() || "none";
	return `title: ${cleanTitle} | text: ${chunk}`;
}

/** Mandatory symmetric prefix for kb-memories dedup/search/store vectors (Invariant #1). */
export function formatMemoryText(fact: string): string {
	return `task: sentence similarity | query: ${fact.trim()}`;
}

/** Media embeddings MUST carry NO text prefix (Invariant #1). */
export function formatMediaInput(dataUri: string): string {
	if (!dataUri.startsWith("data:")) {
		throw new Error("Media embedding input must be a data URI");
	}
	return dataUri;
}

interface EmbeddingItemResponse {
	index?: number;
	embedding?: number[];
}

function parseEmbeddingsResponse(raw: unknown, expectedCount: number): number[][] {
	let vectors: number[][] | null = null;

	if (raw && typeof raw === "object" && "data" in raw) {
		const data = (raw as { data: unknown }).data;
		if (Array.isArray(data) && data.length > 0) {
			const first = data[0];
			if (Array.isArray(first)) {
				vectors = data as number[][];
			} else if (first && typeof first === "object" && "embedding" in first) {
				const items = [...(data as EmbeddingItemResponse[])].sort(
					(a, b) => (a.index ?? 0) - (b.index ?? 0),
				);
				vectors = items.map((item) => item.embedding ?? []);
			}
		} else if (Array.isArray(data) && data.length === 0 && expectedCount === 0) {
			vectors = [];
		}
	}

	if (!vectors || vectors.length !== expectedCount) {
		throw new Error(
			`Embedding model ${EMBEDDING_MODEL} returned unexpected shape (expected ${expectedCount} vectors)`,
		);
	}

	for (const vec of vectors) {
		if (!Array.isArray(vec) || vec.length !== EMBEDDING_DIMENSIONS) {
			throw new Error(
				`Embedding dimension mismatch: expected ${EMBEDDING_DIMENSIONS}, got ${Array.isArray(vec) ? vec.length : typeof vec}`,
			);
		}
	}

	return vectors;
}

export async function embedTexts(
	ai: EmbeddingRunner,
	inputs: readonly string[],
): Promise<number[][]> {
	if (inputs.length === 0) return [];
	const out: number[][] = [];
	for (let i = 0; i < inputs.length; i += MAX_EMBED_BATCH_SIZE) {
		const slice = inputs.slice(i, i + MAX_EMBED_BATCH_SIZE);
		const raw = await ai.run(EMBEDDING_MODEL, { input: slice });
		const parsed = parseEmbeddingsResponse(raw, slice.length);
		out.push(...parsed);
	}
	return out;
}

export async function embedDocumentQuery(ai: EmbeddingRunner, query: string): Promise<number[]> {
	const [vec] = await embedTexts(ai, [formatDocQuery(query)]);
	if (!vec) throw new Error("Failed to embed document query");
	return vec;
}

export async function embedDocumentChunks(
	ai: EmbeddingRunner,
	title: string,
	chunks: readonly string[],
): Promise<number[][]> {
	return embedTexts(
		ai,
		chunks.map((c) => formatDocChunk(title, c)),
	);
}

export async function embedMemoryText(ai: EmbeddingRunner, fact: string): Promise<number[]> {
	const [vec] = await embedTexts(ai, [formatMemoryText(fact)]);
	if (!vec) throw new Error("Failed to embed memory text");
	return vec;
}

export async function embedMediaDataUri(ai: EmbeddingRunner, dataUri: string): Promise<number[]> {
	const [vec] = await embedTexts(ai, [formatMediaInput(dataUri)]);
	if (!vec) throw new Error("Failed to embed media data URI");
	return vec;
}
