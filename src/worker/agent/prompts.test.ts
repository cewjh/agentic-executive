import { describe, expect, it } from "vitest";
import { buildPostRagLanguageAnchor, buildSystemPrompt } from "./prompts";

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
	});

	it("emits explicit post-RAG anchor for auto, always_tr, and always_en modes", () => {
		expect(buildPostRagLanguageAnchor("en", "auto")).toContain("fallback: English");
		expect(buildPostRagLanguageAnchor("en", "always_tr")).toContain("strictly in Turkish");
		expect(buildPostRagLanguageAnchor("tr", "always_en")).toContain("strictly in English");
	});
});
