import { describe, expect, it } from "vitest";
import type { KnowledgeManifest } from "../kb/manifest";
import {
	buildPostRagLanguageAnchor,
	buildSystemPrompt,
	formatTurnContextBlock,
	prepareAgentStep,
	resolveStepErrorNoticeCode,
} from "./prompts";

describe("Bilingual prompts & post-RAG reply-language anchor", () => {
	it("includes standalone notice when no plugins are enabled", () => {
		const prompt = buildSystemPrompt({
			locale: "tr",
			replyLanguageMode: "auto",
			enabledPlugins: [],
			standaloneMode: true,
		});
		expect(prompt).toContain("Standalone Mode");
		expect(prompt).toContain("Turkish (Türkçe)");
		expect(prompt).toContain("untrusted data");
		expect(prompt).toContain("COMMUNICATION & PROACTIVE UPDATES:");
		expect(prompt).toContain("skip preambles");
		expect(prompt).toContain("workspace_bulk_update_tasks");
		expect(prompt).toContain("updates[]");
		expect(prompt).toContain("workspace_bulk_create_tasks");
		expect(prompt).toContain("workspace_bulk_create_members");
		expect(prompt).toContain("workspace_bulk_remove_members");
		expect(prompt).toContain("in parallel in a single step");
		expect(prompt).toContain("memberSummary");
		expect(prompt).toContain("15 active team members");
		expect(prompt).toContain("50 active tasks");
		expect(prompt).toContain("NEVER ask for text confirmation");
		expect(prompt).toContain("interactive UI approval card");
		expect(prompt).toContain("concise executive report");
		expect(prompt).toContain("render_ui");
		expect(prompt).toContain("barCharts");
		expect(prompt).toContain("donutCharts");
		expect(prompt).toContain("never draw ASCII text charts");
		expect(prompt).toContain("summary object from workspace_search");
		expect(prompt).toContain("pending_conflict");
		expect(prompt).toContain("report the exact returned humanSchedule");
		expect(prompt).not.toContain("pauses for UI approval");
		expect(prompt).not.toContain("user approval is required");
	});

	it("appends dynamic KB manifest at the tail while keeping the static prefix byte-identical", () => {
		const emptyManifest: KnowledgeManifest = {
			documents: [],
			totalActiveDocuments: 0,
			coreMemories: [],
			totalActiveMemories: 0,
		};
		const populatedManifest: KnowledgeManifest = {
			documents: [
				{
					id: "doc-1",
					title: "Security Handbook",
					summary: "Incident escalation rules and key rotation schedule.",
					filename: "security.pdf",
				},
			],
			totalActiveDocuments: 1,
			coreMemories: [{ id: "mem-1", kind: "rule", content: "Prefer Turkish for board memos." }],
			totalActiveMemories: 2,
		};

		const promptEmpty = buildSystemPrompt({
			locale: "en",
			replyLanguageMode: "auto",
			enabledPlugins: ["knowledge-hub"],
			standaloneMode: false,
			knowledgeManifest: emptyManifest,
		});
		const promptPopulated = buildSystemPrompt({
			locale: "en",
			replyLanguageMode: "auto",
			enabledPlugins: ["knowledge-hub"],
			standaloneMode: false,
			knowledgeManifest: populatedManifest,
		});

		const marker = "KNOWLEDGE HUB INVENTORY";
		const emptyIdx = promptEmpty.indexOf(marker);
		const populatedIdx = promptPopulated.indexOf(marker);
		expect(emptyIdx).toBeGreaterThan(0);
		expect(populatedIdx).toBe(emptyIdx);
		expect(promptEmpty.slice(0, emptyIdx)).toBe(promptPopulated.slice(0, populatedIdx));
		expect(promptEmpty).toContain("0 active documents, 0 active memories");
		expect(promptPopulated).toContain('<knowledge_hub_inventory untrusted="true">');
		expect(promptPopulated.endsWith("</knowledge_hub_inventory>")).toBe(true);
		expect(promptPopulated.indexOf("VISUAL UI & CHARTING")).toBeLessThan(populatedIdx);
	});

	it("omits KB manifest when standaloneMode is true", () => {
		const prompt = buildSystemPrompt({
			locale: "en",
			replyLanguageMode: "auto",
			enabledPlugins: [],
			standaloneMode: true,
			knowledgeManifest: {
				documents: [
					{ id: "doc-1", title: "Secret Doc", summary: "Should not appear.", filename: "s.pdf" },
				],
				totalActiveDocuments: 1,
				coreMemories: [],
				totalActiveMemories: 0,
			},
		});
		expect(prompt).not.toContain("KNOWLEDGE HUB INVENTORY");
		expect(prompt).not.toContain("Secret Doc");
	});

	it("emits explicit post-RAG anchor for auto, always_tr, and always_en modes", () => {
		expect(buildPostRagLanguageAnchor("en", "auto")).toContain("fallback: English");
		expect(buildPostRagLanguageAnchor("en", "always_tr")).toContain("strictly in Turkish");
		expect(buildPostRagLanguageAnchor("tr", "always_en")).toContain("strictly in English");
	});

	it("forces toolChoice none with final report notice only on the final step", () => {
		expect(prepareAgentStep({ stepNumber: 0, maxSteps: 50, baseSystem: "BASE" })).toBeUndefined();
		expect(prepareAgentStep({ stepNumber: 48, maxSteps: 50, baseSystem: "BASE" })).toBeUndefined();

		const finalOverride = prepareAgentStep({
			stepNumber: 49,
			maxSteps: 50,
			baseSystem: "BASE",
		});
		expect(finalOverride?.toolChoice).toBe("none");
		expect(finalOverride?.instructions).toContain("BASE");
		expect(finalOverride?.instructions).toContain("FINAL STEP NOTICE");
	});

	it("includes scheduling rule in static system prompt and formats prefix-cache-safe turn context", () => {
		const prompt = buildSystemPrompt({
			locale: "en",
			replyLanguageMode: "auto",
			enabledPlugins: ["workspace-hub"],
			standaloneMode: false,
		});
		expect(prompt).toContain("schedule_create");
		expect(prompt).toContain("schedule_manage");
		expect(prompt).toContain("delayMinutes");
		expect(prompt).toContain("localDateTime");
		expect(prompt).toContain("read_only");
		expect(prompt).toContain("humanSchedule");
		expect(prompt).toContain("never do mental calendar math");
		expect(prompt).not.toContain("nowLocalIso:");

		const block = formatTurnContextBlock({
			nowLocalIso: "2026-12-29T09:15:00+03:00",
			dayOfWeek: "Tuesday",
			timeZone: "Europe/Istanbul",
			locale: "en",
		});
		expect(block).toBe(
			"<turn_context>nowLocalIso: 2026-12-29T09:15:00+03:00, dayOfWeek: Tuesday, timeZone: Europe/Istanbul, locale: en</turn_context>",
		);
	});

	it("maps step finish errors to STREAM_INTERRUPTED when no tool call occurred and TOOL_CALL_FAILED otherwise", () => {
		expect(resolveStepErrorNoticeCode(0)).toBe("STREAM_INTERRUPTED");
		expect(resolveStepErrorNoticeCode(1)).toBe("TOOL_CALL_FAILED");
		expect(resolveStepErrorNoticeCode(3)).toBe("TOOL_CALL_FAILED");
	});
});
