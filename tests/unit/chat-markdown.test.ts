import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChatMarkdown } from "../../src/client/features/chat/ChatMarkdown";

function render(content: string, isStreaming = false): string {
	return renderToStaticMarkup(createElement(ChatMarkdown, { content, isStreaming }));
}

describe("ChatMarkdown", () => {
	it("renders headings, bold, italic, and bullet lists without raw markdown markers", () => {
		const md = [
			"### 1. Gecikmiş P0 Görevleri",
			"Workspace Hub üzerinde şu an **2 adet gecikmiş P0 görevi** bulunmaktadır:",
			"* **ENG-42 (API Auth Migration):** 2 gün gecikmiş (Durum: *In Progress*, 16 saat).",
			"* **ENG-47 (Billing Webhook Retry):** 1 gün gecikmiş (Durum: *Todo*, 14 saat).",
		].join("\n");

		const html = render(md);

		expect(html).toContain("<h3");
		expect(html).toContain("1. Gecikmiş P0 Görevleri");
		expect(html).not.toContain("###");
		expect(html).toContain('data-streamdown="strong"');
		expect(html).toContain("2 adet gecikmiş P0 görevi");
		expect(html).not.toContain("**");
		expect(html).toContain("<em");
		expect(html).toContain("In Progress");
		expect(html).toContain("<ul");
		expect(html).toContain("<li");
	});

	it("renders GFM tables and inline code", () => {
		const md = [
			"Use `workspace_search` to inspect tasks:",
			"",
			"| Task | Priority |",
			"| --- | --- |",
			"| ENG-42 | P0 |",
		].join("\n");

		const html = render(md);

		expect(html).toContain("<code");
		expect(html).toContain("workspace_search");
		expect(html).toContain("<table");
		expect(html).toContain("ENG-42");
	});

	it("handles incomplete streaming markdown without throwing", () => {
		const html = render("### Başlık\nBu **yarım kalan bir vurgu", true);
		const plainText = html.replace(/<[^>]+>/g, "");

		expect(html).toContain("<h3");
		expect(html).toContain('data-streamdown="strong"');
		expect(html).toContain('data-sd-animate="true"');
		expect(plainText).toContain("yarım kalan bir vurgu");
		expect(plainText).not.toContain("**");
	});

	it("sanitizes unsafe javascript links", () => {
		const html = render("[click me](javascript:alert(1))");

		expect(html.toLowerCase()).not.toContain("javascript:");
	});
});
