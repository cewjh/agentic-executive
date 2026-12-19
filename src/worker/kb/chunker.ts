export interface ChunkOptions {
	minTokens?: number;
	targetTokens?: number;
	maxTokens?: number;
	overlapTokens?: number;
}

export interface TextChunk {
	chunkIndex: number;
	heading: string | null;
	content: string;
	tokenEstimate: number;
}

/** Fast linear word-based token estimate (~1.3 tokens/word; zero regex backtracking, no tiktoken). */
export function estimateTokens(text: string): number {
	const trimmed = text.trim();
	if (!trimmed) return 0;
	let words = 0;
	let inWord = false;
	for (let i = 0; i < trimmed.length; i += 1) {
		const code = trimmed.charCodeAt(i);
		const ws = code === 32 || code === 9 || code === 10 || code === 13;
		if (!ws && !inWord) {
			words += 1;
			inWord = true;
		} else if (ws) {
			inWord = false;
		}
	}
	return Math.max(1, Math.ceil(words * 1.3));
}

function parseHeading(line: string): string | null {
	const trimmed = line.trim();
	if (!trimmed.startsWith("#")) return null;
	let level = 0;
	while (level < trimmed.length && trimmed.charCodeAt(level) === 35) {
		level += 1;
	}
	if (level === 0 || level > 6 || trimmed.charCodeAt(level) !== 32) return null;
	const text = trimmed.slice(level + 1).trim();
	return text || null;
}

function splitLongText(text: string, maxTokens: number, overlapTokens: number): string[] {
	const words = text.trim().split(/\s+/).filter(Boolean);
	const maxWords = Math.max(20, Math.floor(maxTokens / 1.3));
	const overlapWords = Math.max(
		0,
		Math.min(Math.floor(maxWords / 3), Math.floor(overlapTokens / 1.3)),
	);
	const out: string[] = [];
	let start = 0;
	while (start < words.length) {
		const end = Math.min(words.length, start + maxWords);
		out.push(words.slice(start, end).join(" "));
		if (end >= words.length) break;
		start = Math.max(start + 1, end - overlapWords);
	}
	return out;
}

function takeTailOverlap(text: string, overlapTokens: number): string {
	if (overlapTokens <= 0) return "";
	const words = text.trim().split(/\s+/).filter(Boolean);
	const keep = Math.min(words.length, Math.max(1, Math.floor(overlapTokens / 1.3)));
	return words.slice(words.length - keep).join(" ");
}

/**
 * Paragraph-aware sliding-window Markdown chunker targeting 300-600 tokens.
 * Runs in O(n) with zero backtracking regex so Workflow steps stay well below 10ms Free CPU.
 */
export function chunkMarkdown(markdown: string, options: ChunkOptions = {}): TextChunk[] {
	const targetTokens = options.targetTokens ?? 450;
	const maxTokens = options.maxTokens ?? 600;
	const overlapTokens = options.overlapTokens ?? 60;

	const normalized = markdown.replace(/\r\n/g, "\n").trim();
	if (!normalized) return [];

	const lines = normalized.split("\n");
	const sections: Array<{ heading: string | null; text: string }> = [];
	let currentHeading: string | null = null;
	let paraLines: string[] = [];

	const flushParagraph = () => {
		const text = paraLines.join("\n").trim();
		paraLines = [];
		if (text) {
			sections.push({ heading: currentHeading, text });
		}
	};

	for (const line of lines) {
		const heading = parseHeading(line);
		if (heading) {
			flushParagraph();
			currentHeading = heading;
			continue;
		}
		if (line.trim() === "") {
			flushParagraph();
		} else {
			paraLines.push(line);
		}
	}
	flushParagraph();

	if (sections.length === 0) return [];

	const chunks: TextChunk[] = [];
	let buffer: string[] = [];
	let bufferHeading: string | null = sections[0]?.heading ?? null;
	let bufferTokens = 0;
	let bufferHasFreshContent = false;

	const pushBuffer = (withOverlap: boolean) => {
		const joined = buffer.join("\n\n").trim();
		if (!joined) return;
		chunks.push({
			chunkIndex: chunks.length,
			heading: bufferHeading,
			content: joined,
			tokenEstimate: estimateTokens(joined),
		});
		if (withOverlap) {
			const tail = takeTailOverlap(joined, overlapTokens);
			buffer = tail ? [tail] : [];
			bufferTokens = tail ? estimateTokens(tail) : 0;
		} else {
			buffer = [];
			bufferTokens = 0;
		}
		bufferHasFreshContent = false;
	};

	for (const section of sections) {
		const partTokens = estimateTokens(section.text);

		if (partTokens > maxTokens) {
			if (buffer.length > 0) {
				pushBuffer(false);
			}
			const splits = splitLongText(section.text, maxTokens, overlapTokens);
			for (const piece of splits) {
				chunks.push({
					chunkIndex: chunks.length,
					heading: section.heading,
					content: piece,
					tokenEstimate: estimateTokens(piece),
				});
			}
			bufferHeading = section.heading;
			continue;
		}

		const headingChanged = buffer.length > 0 && section.heading !== bufferHeading;
		if (headingChanged && bufferTokens >= Math.min(200, targetTokens * 0.5)) {
			pushBuffer(false);
			bufferHeading = section.heading;
		} else if (bufferTokens > 0 && bufferTokens + partTokens > maxTokens) {
			pushBuffer(true);
			bufferHeading = section.heading;
		} else if (buffer.length === 0) {
			bufferHeading = section.heading;
		}

		buffer.push(section.text);
		bufferTokens += partTokens;
		bufferHasFreshContent = true;

		if (bufferTokens >= targetTokens) {
			pushBuffer(true);
		}
	}

	if (bufferHasFreshContent) {
		pushBuffer(false);
	}

	return chunks;
}
