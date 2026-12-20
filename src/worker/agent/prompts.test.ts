import { describe, expect, it } from "vitest";
import { buildPostRagLanguageAnchor, buildSystemPrompt, prepareAgentStep } from "./prompts";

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
		expect(prompt).toContain("concise executive report");
		expect(prompt).toContain("render_ui");
		expect(prompt).toContain("barCharts");
		expect(prompt).toContain("donutCharts");
		expect(prompt).toContain("never draw ASCII text charts");
		expect(prompt).toContain("summary object from workspace_search");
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
});
