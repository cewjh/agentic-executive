import { describe, expect, it } from "vitest";
import {
	formatCurrency,
	formatDate,
	formatPercent,
	formatTaskCount,
	toLocaleLower,
	toLocaleUpper,
} from "./format";

describe("Turkish + English Intl formatting helpers", () => {
	it("handles Turkish dotted and dotless I casing correctly", () => {
		expect(toLocaleUpper("bilgi", "tr")).toBe("BİLGİ");
		expect(toLocaleUpper("bilgi", "en")).toBe("BILGI");
		expect(toLocaleLower("İSTANBUL", "tr")).toBe("istanbul");
		expect(toLocaleUpper("ışık", "tr")).toBe("IŞIK");
	});

	it("keeps Turkish task plurals singular after numerals", () => {
		expect(formatTaskCount(0, "tr")).toBe("Görev yok");
		expect(formatTaskCount(1, "tr")).toBe("1 görev");
		expect(formatTaskCount(5, "tr")).toBe("5 görev");
		expect(formatTaskCount(1, "en")).toBe("1 task");
		expect(formatTaskCount(5, "en")).toBe("5 tasks");
	});

	it("formats percentages, dates, and currency with explicit locales", () => {
		expect(formatPercent(62, "tr")).toContain("62");
		expect(formatPercent(62, "tr")).toContain("%");
		expect(formatPercent(62, "en")).toContain("62%");
		expect(formatDate("2026-12-19", "tr")).toContain("19");
		expect(formatDate("2026-12-19", "en")).toContain("2026");
		expect(formatCurrency(1234.5, "TRY", "tr")).toContain("1.234");
		expect(formatCurrency(1234.5, "USD", "en")).toContain("1,234");
	});
});
