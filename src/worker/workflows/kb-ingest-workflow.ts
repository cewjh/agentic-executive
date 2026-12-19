import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import type { AppEnv } from "../env";

export interface KbIngestPayload {
	documentId: string;
	r2Key: string;
	filename: string;
	mimeType: string;
	title: string;
	locale: "en" | "tr";
}

/**
 * Minimal KnowledgeIngestWorkflow stub for Plan 003 scaffold.
 * Full toMarkdown + chunk + embeddinggemma-2 + Vectorize pipeline arrives in Plan 005.
 */
export class KnowledgeIngestWorkflow extends WorkflowEntrypoint<AppEnv, KbIngestPayload> {
	override async run(event: WorkflowEvent<KbIngestPayload>, step: WorkflowStep) {
		return step.do("scaffold-noop", async () => ({
			documentId: event.payload.documentId,
			status: "stub",
		}));
	}
}
