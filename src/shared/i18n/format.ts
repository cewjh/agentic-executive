import type { Locale } from "../constants";

export function getBcp47(locale: Locale): "tr-TR" | "en-US" {
	return locale === "tr" ? "tr-TR" : "en-US";
}

export function toLocaleUpper(value: string, locale: Locale): string {
	return value.toLocaleUpperCase(getBcp47(locale));
}

export function toLocaleLower(value: string, locale: Locale): string {
	return value.toLocaleLowerCase(getBcp47(locale));
}

export function formatDate(
	isoDate: string | Date,
	locale: Locale,
	options: Intl.DateTimeFormatOptions = { year: "numeric", month: "2-digit", day: "2-digit" },
): string {
	const date =
		typeof isoDate === "string"
			? new Date(isoDate.length === 10 ? `${isoDate}T00:00:00Z` : isoDate)
			: isoDate;
	return new Intl.DateTimeFormat(getBcp47(locale), { timeZone: "UTC", ...options }).format(date);
}

export function formatRelativeDays(daysDelta: number, locale: Locale): string {
	const rtf = new Intl.RelativeTimeFormat(getBcp47(locale), { numeric: "auto" });
	return rtf.format(daysDelta, "day");
}

export function formatPercent(pct: number, locale: Locale): string {
	return new Intl.NumberFormat(getBcp47(locale), {
		style: "percent",
		maximumFractionDigits: 0,
	}).format(pct / 100);
}

export function formatCurrency(amount: number, currency: "TRY" | "USD", locale: Locale): string {
	return new Intl.NumberFormat(getBcp47(locale), {
		style: "currency",
		currency,
	}).format(amount);
}

export function formatTaskCount(count: number, locale: Locale): string {
	if (locale === "tr") {
		if (count === 0) return "Görev yok";
		// Turkish nouns after numerals remain singular ("1 görev", "5 görev").
		return `${count} görev`;
	}
	const rule = new Intl.PluralRules("en-US").select(count);
	return rule === "one" ? `${count} task` : `${count} tasks`;
}
