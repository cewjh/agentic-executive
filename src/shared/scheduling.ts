import type { Locale } from "./constants";
import type { ScheduleSpec, ToolScheduleSpec } from "./types";

const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE;
const MAX_CRON_SEARCH_DAYS = 4 * 366 + 31;

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getPartsFormatter(timeZone: string): Intl.DateTimeFormat {
	let fmt = formatterCache.get(timeZone);
	if (!fmt) {
		fmt = new Intl.DateTimeFormat("en-US", {
			timeZone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit",
			second: "2-digit",
			hourCycle: "h23",
		});
		formatterCache.set(timeZone, fmt);
	}
	return fmt;
}

interface ZonedParts {
	year: number;
	month: number; // 1..12
	day: number; // 1..31
	hour: number; // 0..23
	minute: number; // 0..59
	second: number; // 0..59
}

export function isValidIanaTimeZone(tz: string): boolean {
	if (!tz || tz.length > 64 || tz.trim() !== tz) return false;
	try {
		getPartsFormatter(tz);
		return true;
	} catch {
		return false;
	}
}

function assertValidTimeZone(tz: string): void {
	if (!isValidIanaTimeZone(tz)) {
		throw new RangeError(`Invalid IANA time zone: ${tz}`);
	}
}

function getZonedParts(date: Date, timeZone: string): ZonedParts {
	const parts = getPartsFormatter(timeZone).formatToParts(date);
	let year = 0;
	let month = 1;
	let day = 1;
	let hour = 0;
	let minute = 0;
	let second = 0;

	for (const part of parts) {
		switch (part.type) {
			case "year":
				year = Number(part.value);
				break;
			case "month":
				month = Number(part.value);
				break;
			case "day":
				day = Number(part.value);
				break;
			case "hour":
				hour = Number(part.value) % 24;
				break;
			case "minute":
				minute = Number(part.value);
				break;
			case "second":
				second = Number(part.value);
				break;
			default:
				break;
		}
	}

	return { year, month, day, hour, minute, second };
}

function getTimeZoneOffsetMs(utcMs: number, timeZone: string): number {
	const flooredMs = Math.floor(utcMs / MS_PER_SECOND) * MS_PER_SECOND;
	const p = getZonedParts(new Date(flooredMs), timeZone);
	const asUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
	return asUtcMs - flooredMs;
}

function matchesWallClock(
	utcMs: number,
	timeZone: string,
	year: number,
	month: number,
	day: number,
	hour: number,
	minute: number,
): boolean {
	const p = getZonedParts(new Date(utcMs), timeZone);
	return (
		p.year === year && p.month === month && p.day === day && p.hour === hour && p.minute === minute
	);
}

/**
 * Resolves a local wall-clock timestamp `(year, month, day, hour, minute)` in `timeZone`
 * to a single canonical UTC millisecond timestamp:
 * - Normal time: exact matching instant.
 * - Fall-back ambiguous time (DST repeat): fires once at the earlier occurrence/offset.
 * - Spring-forward nonexistent time (DST gap): shifts forward once to the first valid instant.
 */
function resolveZonedWallTime(
	year: number,
	month: number,
	day: number,
	hour: number,
	minute: number,
	timeZone: string,
): number {
	const wallUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0);
	const offsetAtWall = getTimeZoneOffsetMs(wallUtcMs, timeZone);
	const guessMs = wallUtcMs - offsetAtWall;

	const offsetBefore = getTimeZoneOffsetMs(guessMs - MS_PER_DAY, timeZone);
	const offsetAfter = getTimeZoneOffsetMs(guessMs + MS_PER_DAY, timeZone);

	const candBefore = wallUtcMs - offsetBefore;
	const candAfter = wallUtcMs - offsetAfter;

	const matches: number[] = [];
	const seen = new Set<number>();
	for (const cand of [candBefore, guessMs, candAfter]) {
		if (seen.has(cand)) continue;
		seen.add(cand);
		if (matchesWallClock(cand, timeZone, year, month, day, hour, minute)) {
			matches.push(cand);
		}
	}

	if (matches.length > 0) {
		return Math.min(...matches);
	}

	// Nonexistent wall-clock time (spring-forward gap): binary-search for the exact
	// first UTC second where the zone offset shifts out of `offsetBefore`.
	let low = Math.min(candBefore, candAfter);
	let high = Math.max(candBefore, candAfter);
	if (low === high) {
		return low;
	}

	const lowOffset = getTimeZoneOffsetMs(low, timeZone);
	while (high - low > MS_PER_SECOND) {
		const mid = Math.floor((low + high) / (2 * MS_PER_SECOND)) * MS_PER_SECOND;
		if (getTimeZoneOffsetMs(mid, timeZone) === lowOffset) {
			low = mid;
		} else {
			high = mid;
		}
	}
	return high;
}

/**
 * Converts a naive local wall-clock datetime (`YYYY-MM-DDTHH:mm` or `YYYY-MM-DDTHH:mm:ss`)
 * in the given IANA timezone to a canonical UTC ISO-8601 string.
 * Rejects invalid timezones and nonexistent calendar dates (e.g. `2026-02-30T14:30`).
 */
export function resolveZonedLocalDateTimeToIso(
	localDateTime: string,
	timeZone: string,
): string | null {
	if (!isValidIanaTimeZone(timeZone)) return null;
	const match = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(
		localDateTime,
	);
	if (!match) return null;

	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	const hour = Number(match[4]);
	const minute = Number(match[5]);
	const second = match[6] !== undefined ? Number(match[6]) : 0;

	if (month < 1 || month > 12) return null;
	if (day < 1 || day > daysInMonth(year, month)) return null;

	const ms =
		resolveZonedWallTime(year, month, day, hour, minute, timeZone) + second * MS_PER_SECOND;
	return new Date(ms).toISOString();
}

/**
 * Normalizes a tool-facing schedule specification into a canonical `ScheduleSpec`.
 * For `kind: "once"`, resolves with priority `delayMinutes` > `localDateTime` > `runAtIso`.
 */
export function resolveToolScheduleSpec(
	spec: ToolScheduleSpec,
	timeZone: string,
	now: Date = new Date(),
): ScheduleSpec | null {
	if (spec.kind !== "once") {
		return spec;
	}

	let runAtIso: string | null = null;
	if (spec.delayMinutes !== undefined) {
		const nowMs = now.getTime();
		if (
			Number.isNaN(nowMs) ||
			!Number.isFinite(spec.delayMinutes) ||
			!Number.isInteger(spec.delayMinutes) ||
			spec.delayMinutes < 1
		) {
			return null;
		}
		runAtIso = new Date(nowMs + spec.delayMinutes * MS_PER_MINUTE).toISOString();
	} else if (spec.localDateTime !== undefined) {
		runAtIso = resolveZonedLocalDateTimeToIso(spec.localDateTime, timeZone);
	} else if (spec.runAtIso !== undefined) {
		const parsedMs = Date.parse(spec.runAtIso);
		if (Number.isNaN(parsedMs)) return null;
		runAtIso = new Date(parsedMs).toISOString();
	}

	if (runAtIso === null) return null;

	const normalized: ScheduleSpec = { kind: "once", runAtIso };
	if (spec.endsAtIso !== undefined) {
		normalized.endsAtIso = spec.endsAtIso;
	}
	if (spec.maxRuns !== undefined) {
		normalized.maxRuns = spec.maxRuns;
	}
	return normalized;
}

export interface ParsedCronExpression {
	minutes: number[];
	hours: number[];
	daysOfMonth: number[];
	months: number[];
	daysOfWeek: number[];
}

function parseCronField(
	field: string,
	min: number,
	max: number,
	normalizeValue?: (value: number) => number,
): number[] | null {
	if (!field) return null;
	const values = new Set<number>();
	const segments = field.split(",");

	for (const segment of segments) {
		if (!segment) return null;
		const slashParts = segment.split("/");
		if (slashParts.length > 2) return null;

		const base = slashParts[0];
		const stepStr = slashParts[1];
		if (!base) return null;

		let step = 1;
		if (stepStr !== undefined) {
			if (!/^\d+$/.test(stepStr)) return null;
			step = Number(stepStr);
			if (!Number.isInteger(step) || step < 1) return null;
		}

		let start: number;
		let end: number;

		if (base === "*") {
			start = min;
			end = max;
		} else if (base.includes("-")) {
			const rangeParts = base.split("-");
			if (rangeParts.length !== 2) return null;
			const startStr = rangeParts[0];
			const endStr = rangeParts[1];
			if (!startStr || !endStr || !/^\d+$/.test(startStr) || !/^\d+$/.test(endStr)) {
				return null;
			}
			start = Number(startStr);
			end = Number(endStr);
			if (start < min || end > max || start > end) return null;
		} else {
			if (stepStr !== undefined) return null;
			if (!/^\d+$/.test(base)) return null;
			const single = Number(base);
			if (single < min || single > max) return null;
			start = single;
			end = single;
		}

		for (let v = start; v <= end; v += step) {
			values.add(normalizeValue ? normalizeValue(v) : v);
		}
	}

	if (values.size === 0) return null;
	return [...values].sort((a, b) => a - b);
}

/**
 * Parses a standard 5-field cron expression (`minute hour day-of-month month day-of-week`).
 * Supports `*`, `*\/n`, single values, ranges `a-b`, stepped ranges `a-b/n`, comma lists,
 * and normalizes day-of-week `7` to `0` (Sunday).
 */
export function parseCronExpression(expr: string): ParsedCronExpression | null {
	const trimmed = expr.trim();
	if (!trimmed) return null;
	const fields = trimmed.split(/\s+/);
	if (fields.length !== 5) return null;

	const [minField, hourField, domField, monthField, dowField] = fields;
	if (!minField || !hourField || !domField || !monthField || !dowField) return null;

	const minutes = parseCronField(minField, 0, 59);
	const hours = parseCronField(hourField, 0, 23);
	const daysOfMonth = parseCronField(domField, 1, 31);
	const months = parseCronField(monthField, 1, 12);
	const daysOfWeek = parseCronField(dowField, 0, 7, (v) => (v === 7 ? 0 : v));

	if (!minutes || !hours || !daysOfMonth || !months || !daysOfWeek) {
		return null;
	}

	return { minutes, hours, daysOfMonth, months, daysOfWeek };
}

function parseLocalTime(localTime: string): { hour: number; minute: number } | null {
	const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(localTime);
	if (!match) return null;
	return { hour: Number(match[1]), minute: Number(match[2]) };
}

function daysInMonth(year: number, month: number): number {
	return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function getIsoDayOfWeek(year: number, month: number, day: number): number {
	const jsDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
	return jsDay === 0 ? 7 : jsDay;
}

function addCalendarDays(
	year: number,
	month: number,
	day: number,
	offsetDays: number,
): { year: number; month: number; day: number } {
	const d = new Date(Date.UTC(year, month - 1, day + offsetDays));
	return {
		year: d.getUTCFullYear(),
		month: d.getUTCMonth() + 1,
		day: d.getUTCDate(),
	};
}

function formatOffsetIso(offsetMs: number): string {
	if (offsetMs === 0) return "Z";
	const sign = offsetMs >= 0 ? "+" : "-";
	const absMinutes = Math.round(Math.abs(offsetMs) / MS_PER_MINUTE);
	const hh = String(Math.floor(absMinutes / 60)).padStart(2, "0");
	const mm = String(absMinutes % 60).padStart(2, "0");
	return `${sign}${hh}:${mm}`;
}

export function computeNextRunAt(
	spec: ScheduleSpec,
	timezone: string,
	afterDate: Date,
	completedRuns = 0,
): string | null {
	assertValidTimeZone(timezone);

	const afterMs = afterDate.getTime();
	if (Number.isNaN(afterMs)) return null;

	if (spec.maxRuns != null && completedRuns >= spec.maxRuns) {
		return null;
	}

	let endsAtMs: number | null = null;
	if (spec.endsAtIso != null) {
		endsAtMs = Date.parse(spec.endsAtIso);
		if (Number.isNaN(endsAtMs) || afterMs >= endsAtMs) {
			return null;
		}
	}

	const finalize = (candidateMs: number | null): string | null => {
		if (candidateMs === null || candidateMs <= afterMs) return null;
		if (endsAtMs !== null && candidateMs > endsAtMs) return null;
		return new Date(candidateMs).toISOString();
	};

	switch (spec.kind) {
		case "once": {
			if (completedRuns > 0) return null;
			const targetMs = Date.parse(spec.runAtIso);
			if (Number.isNaN(targetMs)) return null;
			return finalize(targetMs);
		}
		case "interval": {
			if (!Number.isFinite(spec.everyMinutes) || spec.everyMinutes < 1) return null;
			return finalize(afterMs + spec.everyMinutes * MS_PER_MINUTE);
		}
		case "daily": {
			const time = parseLocalTime(spec.localTime);
			if (!time) return null;
			const start = getZonedParts(afterDate, timezone);
			for (let offset = 0; offset <= 3; offset++) {
				const cal = addCalendarDays(start.year, start.month, start.day, offset);
				const candidateMs = resolveZonedWallTime(
					cal.year,
					cal.month,
					cal.day,
					time.hour,
					time.minute,
					timezone,
				);
				if (candidateMs > afterMs) {
					return finalize(candidateMs);
				}
			}
			return null;
		}
		case "weekly": {
			const time = parseLocalTime(spec.localTime);
			if (!time || spec.daysOfWeek.length === 0) return null;
			const allowedDays = new Set(spec.daysOfWeek);
			const start = getZonedParts(afterDate, timezone);
			for (let offset = 0; offset <= 14; offset++) {
				const cal = addCalendarDays(start.year, start.month, start.day, offset);
				if (!allowedDays.has(getIsoDayOfWeek(cal.year, cal.month, cal.day))) continue;
				const candidateMs = resolveZonedWallTime(
					cal.year,
					cal.month,
					cal.day,
					time.hour,
					time.minute,
					timezone,
				);
				if (candidateMs > afterMs) {
					return finalize(candidateMs);
				}
			}
			return null;
		}
		case "monthly": {
			const time = parseLocalTime(spec.localTime);
			if (!time) return null;
			const start = getZonedParts(afterDate, timezone);
			for (let monthOffset = 0; monthOffset <= 12; monthOffset++) {
				const totalMonths = start.year * 12 + (start.month - 1) + monthOffset;
				const targetYear = Math.floor(totalMonths / 12);
				const targetMonth = (totalMonths % 12) + 1;
				const maxDay = daysInMonth(targetYear, targetMonth);
				const targetDay =
					spec.dayOfMonth === "last" ? maxDay : Math.min(Math.max(1, spec.dayOfMonth), maxDay);
				const candidateMs = resolveZonedWallTime(
					targetYear,
					targetMonth,
					targetDay,
					time.hour,
					time.minute,
					timezone,
				);
				if (candidateMs > afterMs) {
					return finalize(candidateMs);
				}
			}
			return null;
		}
		case "cron": {
			const parsed = parseCronExpression(spec.expression);
			if (!parsed) return null;
			const rawFields = spec.expression.trim().split(/\s+/);
			const domWildcard = rawFields[2] === "*";
			const dowWildcard = rawFields[4] === "*";
			const monthSet = new Set(parsed.months);
			const domSet = new Set(parsed.daysOfMonth);
			const dowSet = new Set(parsed.daysOfWeek);

			const start = getZonedParts(afterDate, timezone);
			let cursorYear = start.year;
			let cursorMonth = start.month;
			let cursorDay = start.day;
			let daysScanned = 0;

			while (daysScanned < MAX_CRON_SEARCH_DAYS) {
				if (
					endsAtMs !== null &&
					Date.UTC(cursorYear, cursorMonth - 1, cursorDay) - MS_PER_DAY > endsAtMs
				) {
					return null;
				}

				if (!monthSet.has(cursorMonth)) {
					const remainingInMonth = daysInMonth(cursorYear, cursorMonth) - cursorDay + 1;
					const next = addCalendarDays(cursorYear, cursorMonth, cursorDay, remainingInMonth);
					cursorYear = next.year;
					cursorMonth = next.month;
					cursorDay = next.day;
					daysScanned += remainingInMonth;
					continue;
				}

				const domMatch = domSet.has(cursorDay);
				const jsDow = new Date(Date.UTC(cursorYear, cursorMonth - 1, cursorDay)).getUTCDay();
				const dowMatch = dowSet.has(jsDow);

				// Vixie cron semantics: when both DOM and DOW are restricted, match either;
				// when only one (or neither) is restricted, both conditions must hold.
				const dayMatches =
					!domWildcard && !dowWildcard ? domMatch || dowMatch : domMatch && dowMatch;

				if (dayMatches) {
					for (const hour of parsed.hours) {
						for (const minute of parsed.minutes) {
							const candidateMs = resolveZonedWallTime(
								cursorYear,
								cursorMonth,
								cursorDay,
								hour,
								minute,
								timezone,
							);
							if (candidateMs > afterMs) {
								return finalize(candidateMs);
							}
						}
					}
				}

				const next = addCalendarDays(cursorYear, cursorMonth, cursorDay, 1);
				cursorYear = next.year;
				cursorMonth = next.month;
				cursorDay = next.day;
				daysScanned += 1;
			}

			return null;
		}
	}
}

export function computeUpcomingRuns(
	spec: ScheduleSpec,
	timezone: string,
	afterDate: Date,
	count = 3,
	completedRuns = 0,
): string[] {
	if (count <= 0) return [];
	const results: string[] = [];
	let cursor = afterDate;
	let runsSoFar = completedRuns;

	for (let i = 0; i < count; i++) {
		const next = computeNextRunAt(spec, timezone, cursor, runsSoFar);
		if (next === null) break;
		results.push(next);
		cursor = new Date(next);
		runsSoFar += 1;
	}

	return results;
}

export function formatZonedTurnContext(
	now: Date,
	timezone: string,
	locale: Locale,
): { nowLocalIso: string; dayOfWeek: string; timeZone: string; locale: Locale } {
	const safeTz = isValidIanaTimeZone(timezone) ? timezone : "UTC";
	const p = getZonedParts(now, safeTz);
	const offsetMs = getTimeZoneOffsetMs(now.getTime(), safeTz);
	const yyyy = String(p.year).padStart(4, "0");
	const mm = String(p.month).padStart(2, "0");
	const dd = String(p.day).padStart(2, "0");
	const hh = String(p.hour).padStart(2, "0");
	const mi = String(p.minute).padStart(2, "0");
	const ss = String(p.second).padStart(2, "0");
	const bcp47 = locale === "tr" ? "tr-TR" : "en-US";
	const dayOfWeek = new Intl.DateTimeFormat(bcp47, {
		timeZone: safeTz,
		weekday: "long",
	}).format(now);

	return {
		nowLocalIso: `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}${formatOffsetIso(offsetMs)}`,
		dayOfWeek,
		timeZone: safeTz,
		locale,
	};
}

const WEEKDAY_LABELS_EN: Record<number, string> = {
	1: "Mon",
	2: "Tue",
	3: "Wed",
	4: "Thu",
	5: "Fri",
	6: "Sat",
	7: "Sun",
};

const WEEKDAY_LABELS_TR: Record<number, string> = {
	1: "Pzt",
	2: "Sal",
	3: "Çar",
	4: "Per",
	5: "Cum",
	6: "Cmt",
	7: "Paz",
};

export function describeScheduleHuman(
	spec: ScheduleSpec,
	timezone: string,
	locale: Locale,
): string {
	const safeTz = isValidIanaTimeZone(timezone) ? timezone : "UTC";
	const bcp47 = locale === "tr" ? "tr-TR" : "en-US";

	switch (spec.kind) {
		case "once": {
			const date = new Date(spec.runAtIso);
			if (Number.isNaN(date.getTime())) {
				return locale === "tr" ? `Tek sefer (${safeTz})` : `Once (${safeTz})`;
			}
			const formatted = new Intl.DateTimeFormat(bcp47, {
				timeZone: safeTz,
				dateStyle: "medium",
				timeStyle: "short",
			}).format(date);
			return locale === "tr"
				? `Tek sefer: ${formatted} (${safeTz})`
				: `Once: ${formatted} (${safeTz})`;
		}
		case "interval": {
			return locale === "tr"
				? `Her ${spec.everyMinutes} dakikada bir`
				: `Every ${spec.everyMinutes} min`;
		}
		case "daily": {
			return locale === "tr"
				? `Her gün ${spec.localTime} (${safeTz})`
				: `Daily at ${spec.localTime} (${safeTz})`;
		}
		case "weekly": {
			const map = locale === "tr" ? WEEKDAY_LABELS_TR : WEEKDAY_LABELS_EN;
			const sorted = [...new Set(spec.daysOfWeek)].sort((a, b) => a - b);
			const isWeekdays =
				sorted.length === 5 &&
				sorted[0] === 1 &&
				sorted[1] === 2 &&
				sorted[2] === 3 &&
				sorted[3] === 4 &&
				sorted[4] === 5;
			if (isWeekdays) {
				return locale === "tr"
					? `Hafta içi ${spec.localTime} (${safeTz})`
					: `Weekdays at ${spec.localTime} (${safeTz})`;
			}
			const labels = sorted.map((d) => map[d] ?? String(d)).join(", ");
			return locale === "tr"
				? `${labels} ${spec.localTime} (${safeTz})`
				: `${labels} at ${spec.localTime} (${safeTz})`;
		}
		case "monthly": {
			if (spec.dayOfMonth === "last") {
				return locale === "tr"
					? `Her ayın son günü ${spec.localTime} (${safeTz})`
					: `Last day of month at ${spec.localTime} (${safeTz})`;
			}
			return locale === "tr"
				? `Her ayın ${spec.dayOfMonth}. günü ${spec.localTime} (${safeTz})`
				: `Monthly on day ${spec.dayOfMonth} at ${spec.localTime} (${safeTz})`;
		}
		case "cron": {
			return locale === "tr"
				? `Cron: ${spec.expression} (${safeTz})`
				: `Cron: ${spec.expression} (${safeTz})`;
		}
	}
}
