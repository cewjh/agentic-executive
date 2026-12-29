import { describe, expect, it } from "vitest";
import {
	computeNextRunAt,
	computeUpcomingRuns,
	describeScheduleHuman,
	formatZonedTurnContext,
	isValidIanaTimeZone,
	parseCronExpression,
	resolveToolScheduleSpec,
	resolveZonedLocalDateTimeToIso,
} from "./scheduling";
import {
	ChatBodyOptionsSchema,
	CreateScheduleInputSchema,
	ScheduleSpecSchema,
	ToolScheduleSpecSchema,
	UpdateScheduleInputSchema,
} from "./schemas";

describe("isValidIanaTimeZone", () => {
	it("accepts standard IANA zones", () => {
		expect(isValidIanaTimeZone("UTC")).toBe(true);
		expect(isValidIanaTimeZone("America/New_York")).toBe(true);
		expect(isValidIanaTimeZone("Europe/Istanbul")).toBe(true);
		expect(isValidIanaTimeZone("Europe/Berlin")).toBe(true);
		expect(isValidIanaTimeZone("Asia/Tokyo")).toBe(true);
	});

	it("rejects empty, padded, overlong, or unknown zones", () => {
		expect(isValidIanaTimeZone("")).toBe(false);
		expect(isValidIanaTimeZone("  UTC")).toBe(false);
		expect(isValidIanaTimeZone("UTC ")).toBe(false);
		expect(isValidIanaTimeZone("Mars/Olympus_Mons")).toBe(false);
		expect(isValidIanaTimeZone("A".repeat(65))).toBe(false);
	});
});

describe("parseCronExpression", () => {
	it("parses wildcards, steps, ranges, stepped ranges, lists, and normalizes DOW 7 to 0", () => {
		expect(parseCronExpression("* * * * *")).toEqual({
			minutes: Array.from({ length: 60 }, (_, i) => i),
			hours: Array.from({ length: 24 }, (_, i) => i),
			daysOfMonth: Array.from({ length: 31 }, (_, i) => i + 1),
			months: Array.from({ length: 12 }, (_, i) => i + 1),
			daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
		});

		expect(parseCronExpression("*/15 9-17/2 1,15 1-6 5-7")).toEqual({
			minutes: [0, 15, 30, 45],
			hours: [9, 11, 13, 15, 17],
			daysOfMonth: [1, 15],
			months: [1, 2, 3, 4, 5, 6],
			daysOfWeek: [0, 5, 6],
		});

		expect(parseCronExpression("0 8 * * 7")).toEqual({
			minutes: [0],
			hours: [8],
			daysOfMonth: Array.from({ length: 31 }, (_, i) => i + 1),
			months: Array.from({ length: 12 }, (_, i) => i + 1),
			daysOfWeek: [0],
		});
	});

	it("rejects malformed or out-of-range expressions", () => {
		expect(parseCronExpression("")).toBeNull();
		expect(parseCronExpression("0 9 * *")).toBeNull();
		expect(parseCronExpression("0 9 * * * *")).toBeNull();
		expect(parseCronExpression("60 9 * * *")).toBeNull();
		expect(parseCronExpression("0 24 * * *")).toBeNull();
		expect(parseCronExpression("0 9 0 * *")).toBeNull();
		expect(parseCronExpression("0 9 32 * *")).toBeNull();
		expect(parseCronExpression("0 9 * 13 *")).toBeNull();
		expect(parseCronExpression("0 9 * * 8")).toBeNull();
		expect(parseCronExpression("*/0 * * * *")).toBeNull();
		expect(parseCronExpression("5-2 * * * *")).toBeNull();
		expect(parseCronExpression("5/2 * * * *")).toBeNull();
		expect(parseCronExpression("0 9 * * MON")).toBeNull();
		expect(parseCronExpression("1, * * * *")).toBeNull();
	});
});

describe("computeNextRunAt", () => {
	it("throws RangeError for invalid timezone", () => {
		expect(() =>
			computeNextRunAt({ kind: "daily", localTime: "09:00" }, "Not/A_Zone", new Date()),
		).toThrow(RangeError);
	});

	it("handles once schedules", () => {
		const spec = { kind: "once" as const, runAtIso: "2026-06-15T12:00:00+02:00" };
		expect(computeNextRunAt(spec, "UTC", new Date("2026-06-15T09:59:59Z"), 0)).toBe(
			"2026-06-15T10:00:00.000Z",
		);
		expect(computeNextRunAt(spec, "UTC", new Date("2026-06-15T10:00:00Z"), 0)).toBeNull();
		expect(computeNextRunAt(spec, "UTC", new Date("2026-06-15T08:00:00Z"), 1)).toBeNull();
		expect(
			computeNextRunAt(
				{ ...spec, endsAtIso: "2026-06-15T09:00:00Z" },
				"UTC",
				new Date("2026-06-15T08:00:00Z"),
				0,
			),
		).toBeNull();
		expect(
			computeNextRunAt({ ...spec, maxRuns: 1 }, "UTC", new Date("2026-06-15T08:00:00Z"), 1),
		).toBeNull();
	});

	it("handles interval schedules with bounds", () => {
		const spec = { kind: "interval" as const, everyMinutes: 30, maxRuns: 2 };
		expect(computeNextRunAt(spec, "UTC", new Date("2026-05-01T10:00:00Z"), 0)).toBe(
			"2026-05-01T10:30:00.000Z",
		);
		expect(computeNextRunAt(spec, "UTC", new Date("2026-05-01T10:30:00Z"), 1)).toBe(
			"2026-05-01T11:00:00.000Z",
		);
		expect(computeNextRunAt(spec, "UTC", new Date("2026-05-01T11:00:00Z"), 2)).toBeNull();
		expect(
			computeNextRunAt(
				{ kind: "interval", everyMinutes: 15, endsAtIso: "2026-05-01T10:10:00Z" },
				"UTC",
				new Date("2026-05-01T10:00:00Z"),
			),
		).toBeNull();
	});

	it("handles daily schedules in Europe/Istanbul (permanent UTC+3)", () => {
		const spec = { kind: "daily" as const, localTime: "09:00" };
		// 05:30 UTC is 08:30 TRT -> same day 06:00 UTC (09:00 TRT)
		expect(computeNextRunAt(spec, "Europe/Istanbul", new Date("2026-05-01T05:30:00Z"))).toBe(
			"2026-05-01T06:00:00.000Z",
		);
		// 06:00 UTC is 09:00 TRT -> next day 06:00 UTC
		expect(computeNextRunAt(spec, "Europe/Istanbul", new Date("2026-05-01T06:00:00Z"))).toBe(
			"2026-05-02T06:00:00.000Z",
		);
		// Crosses month/year boundary cleanly (Dec 31 2026 23:00 TRT = 20:00 UTC)
		expect(computeNextRunAt(spec, "Europe/Istanbul", new Date("2026-12-31T20:00:00Z"))).toBe(
			"2027-01-01T06:00:00.000Z",
		);
	});

	it("handles weekly schedules using ISO weekdays (1=Mon..7=Sun)", () => {
		// 2026-05-01 is Friday (ISO 5)
		const spec = { kind: "weekly" as const, daysOfWeek: [1, 5, 7], localTime: "09:30" };
		expect(computeNextRunAt(spec, "UTC", new Date("2026-05-01T08:00:00Z"))).toBe(
			"2026-05-01T09:30:00.000Z",
		);
		expect(computeNextRunAt(spec, "UTC", new Date("2026-05-01T09:30:00Z"))).toBe(
			"2026-05-03T09:30:00.000Z", // Sunday (7)
		);
		expect(computeNextRunAt(spec, "UTC", new Date("2026-05-03T09:30:00Z"))).toBe(
			"2026-05-04T09:30:00.000Z", // Monday (1)
		);
	});

	it("handles monthly clamping (Feb 28 non-leap, Feb 29 leap, Apr 30) and 'last'", () => {
		const spec31 = { kind: "monthly" as const, dayOfMonth: 31, localTime: "10:00" };
		expect(computeNextRunAt(spec31, "UTC", new Date("2026-01-31T10:00:00Z"))).toBe(
			"2026-02-28T10:00:00.000Z",
		);
		expect(computeNextRunAt(spec31, "UTC", new Date("2026-02-28T10:00:00Z"))).toBe(
			"2026-03-31T10:00:00.000Z",
		);
		expect(computeNextRunAt(spec31, "UTC", new Date("2026-03-31T10:00:00Z"))).toBe(
			"2026-04-30T10:00:00.000Z",
		);
		// Leap year 2028
		expect(computeNextRunAt(spec31, "UTC", new Date("2028-01-31T10:00:00Z"))).toBe(
			"2028-02-29T10:00:00.000Z",
		);

		const specLast = { kind: "monthly" as const, dayOfMonth: "last" as const, localTime: "18:00" };
		expect(computeNextRunAt(specLast, "Europe/Istanbul", new Date("2026-02-01T00:00:00Z"))).toBe(
			"2026-02-28T15:00:00.000Z",
		);
		expect(computeNextRunAt(specLast, "Europe/Istanbul", new Date("2028-02-01T00:00:00Z"))).toBe(
			"2028-02-29T15:00:00.000Z",
		);
	});

	it("handles cron schedules including DOW 7->0, leap day, and Vixie DOM+DOW OR semantics", () => {
		// Weekdays 09:00 UTC starting Friday 2026-05-01 09:00 -> Monday 2026-05-04 09:00
		expect(
			computeNextRunAt(
				{ kind: "cron", expression: "0 9 * * 1-5" },
				"UTC",
				new Date("2026-05-01T09:00:00Z"),
			),
		).toBe("2026-05-04T09:00:00.000Z");

		// Sunday using DOW 7
		expect(
			computeNextRunAt(
				{ kind: "cron", expression: "0 8 * * 7" },
				"UTC",
				new Date("2026-05-01T09:00:00Z"),
			),
		).toBe("2026-05-03T08:00:00.000Z");

		// Leap day search across years
		expect(
			computeNextRunAt(
				{ kind: "cron", expression: "0 9 29 2 *" },
				"UTC",
				new Date("2026-03-01T00:00:00Z"),
			),
		).toBe("2028-02-29T09:00:00.000Z");

		// Both DOM (15) and DOW (1=Mon) restricted -> match either (Vixie OR)
		// 2026-06-01 is Monday (before June 15)
		expect(
			computeNextRunAt(
				{ kind: "cron", expression: "0 9 15 6 1" },
				"UTC",
				new Date("2026-05-31T00:00:00Z"),
			),
		).toBe("2026-06-01T09:00:00.000Z");

		// Invalid cron returns null
		expect(
			computeNextRunAt(
				{ kind: "cron", expression: "bad cron" },
				"UTC",
				new Date("2026-05-01T00:00:00Z"),
			),
		).toBeNull();
	});

	it("DST spring-forward (America/New_York 2026-03-08 02:30): shifts forward once to first valid instant (03:00 EDT)", () => {
		const dailySpec = { kind: "daily" as const, localTime: "02:30" };
		// 2026-03-08 06:00Z is 01:00 EST (before the 02:00->03:00 spring-forward jump at 07:00Z)
		const first = computeNextRunAt(dailySpec, "America/New_York", new Date("2026-03-08T06:00:00Z"));
		expect(first).toBe("2026-03-08T07:00:00.000Z"); // 03:00 EDT

		// Immediately after firing, does NOT fire again on 2026-03-08
		const second = computeNextRunAt(dailySpec, "America/New_York", new Date(first as string));
		expect(second).toBe("2026-03-09T06:30:00.000Z"); // 02:30 EDT

		// Same behavior for cron 30 2 * * *
		const cronSpec = { kind: "cron" as const, expression: "30 2 * * *" };
		expect(computeNextRunAt(cronSpec, "America/New_York", new Date("2026-03-08T06:00:00Z"))).toBe(
			"2026-03-08T07:00:00.000Z",
		);
		expect(computeNextRunAt(cronSpec, "America/New_York", new Date("2026-03-08T07:00:00Z"))).toBe(
			"2026-03-09T06:30:00.000Z",
		);
	});

	it("DST spring-forward (Europe/Berlin 2026-03-29 02:30): shifts forward once to 03:00 CEST", () => {
		const spec = { kind: "daily" as const, localTime: "02:30" };
		expect(computeNextRunAt(spec, "Europe/Berlin", new Date("2026-03-29T00:00:00Z"))).toBe(
			"2026-03-29T01:00:00.000Z",
		); // 03:00 CEST
		expect(computeNextRunAt(spec, "Europe/Berlin", new Date("2026-03-29T01:00:00Z"))).toBe(
			"2026-03-30T00:30:00.000Z",
		); // 02:30 CEST
	});

	it("DST fall-back (America/New_York 2026-11-01 01:30): fires once at earlier offset (01:30 EDT)", () => {
		const dailySpec = { kind: "daily" as const, localTime: "01:30" };
		// 2026-11-01 04:00Z is 00:00 EDT (before ambiguous 01:00-02:00 window)
		const first = computeNextRunAt(dailySpec, "America/New_York", new Date("2026-11-01T04:00:00Z"));
		expect(first).toBe("2026-11-01T05:30:00.000Z"); // 01:30 EDT (first occurrence)

		// After first occurrence (and even mid-overlap at 06:00Z), does NOT repeat at 06:30Z (01:30 EST)
		expect(computeNextRunAt(dailySpec, "America/New_York", new Date(first as string))).toBe(
			"2026-11-02T06:30:00.000Z", // 01:30 EST
		);
		expect(computeNextRunAt(dailySpec, "America/New_York", new Date("2026-11-01T06:00:00Z"))).toBe(
			"2026-11-02T06:30:00.000Z",
		);

		// Hourly cron does not duplicate 01:00 across fall-back
		const hourlyCron = { kind: "cron" as const, expression: "0 * * * *" };
		const runs = computeUpcomingRuns(
			hourlyCron,
			"America/New_York",
			new Date("2026-11-01T03:30:00Z"), // 23:30 EDT Oct 31
			4,
		);
		expect(runs).toEqual([
			"2026-11-01T04:00:00.000Z", // 00:00 EDT
			"2026-11-01T05:00:00.000Z", // 01:00 EDT (once — 06:00Z skipped!)
			"2026-11-01T07:00:00.000Z", // 02:00 EST
			"2026-11-01T08:00:00.000Z", // 03:00 EST
		]);
	});

	it("respects endsAtIso and maxRuns on recurring schedules", () => {
		const spec = {
			kind: "daily" as const,
			localTime: "09:00",
			endsAtIso: "2026-05-03T09:00:00Z",
			maxRuns: 2,
		};
		expect(computeUpcomingRuns(spec, "UTC", new Date("2026-05-01T00:00:00Z"), 5)).toEqual([
			"2026-05-01T09:00:00.000Z",
			"2026-05-02T09:00:00.000Z",
		]);
		const specEndBound = {
			kind: "daily" as const,
			localTime: "09:00",
			endsAtIso: "2026-05-02T09:00:00Z",
		};
		expect(computeUpcomingRuns(specEndBound, "UTC", new Date("2026-05-01T00:00:00Z"), 5)).toEqual([
			"2026-05-01T09:00:00.000Z",
			"2026-05-02T09:00:00.000Z",
		]);
	});
});

describe("computeUpcomingRuns", () => {
	it("defaults to 3 runs and returns empty for non-positive count", () => {
		const spec = { kind: "daily" as const, localTime: "09:00" };
		expect(computeUpcomingRuns(spec, "UTC", new Date("2026-05-01T00:00:00Z"))).toEqual([
			"2026-05-01T09:00:00.000Z",
			"2026-05-02T09:00:00.000Z",
			"2026-05-03T09:00:00.000Z",
		]);
		expect(computeUpcomingRuns(spec, "UTC", new Date("2026-05-01T00:00:00Z"), 0)).toEqual([]);
	});

	it("returns single run for once schedule", () => {
		expect(
			computeUpcomingRuns(
				{ kind: "once", runAtIso: "2026-05-10T12:00:00Z" },
				"UTC",
				new Date("2026-05-01T00:00:00Z"),
				3,
			),
		).toEqual(["2026-05-10T12:00:00.000Z"]);
	});
});

describe("formatZonedTurnContext", () => {
	it("formats local ISO with offset and localized weekday", () => {
		const trCtx = formatZonedTurnContext(new Date("2026-05-01T06:15:30Z"), "Europe/Istanbul", "tr");
		expect(trCtx).toEqual({
			nowLocalIso: "2026-05-01T09:15:30+03:00",
			dayOfWeek: "Cuma",
			timeZone: "Europe/Istanbul",
			locale: "tr",
		});

		const nySummer = formatZonedTurnContext(
			new Date("2026-07-04T16:00:00Z"),
			"America/New_York",
			"en",
		);
		expect(nySummer.nowLocalIso).toBe("2026-07-04T12:00:00-04:00");
		expect(nySummer.dayOfWeek).toBe("Saturday");

		const nyWinter = formatZonedTurnContext(
			new Date("2026-01-15T16:00:00Z"),
			"America/New_York",
			"en",
		);
		expect(nyWinter.nowLocalIso).toBe("2026-01-15T11:00:00-05:00");
	});

	it("falls back to UTC on invalid timezone", () => {
		const ctx = formatZonedTurnContext(new Date("2026-05-01T06:00:00Z"), "Invalid/Zone", "en");
		expect(ctx.timeZone).toBe("UTC");
		expect(ctx.nowLocalIso).toBe("2026-05-01T06:00:00Z");
	});
});

describe("describeScheduleHuman", () => {
	it("formats all 6 kinds in EN and TR", () => {
		expect(
			describeScheduleHuman({ kind: "once", runAtIso: "2026-05-01T09:00:00Z" }, "UTC", "en"),
		).toContain("Once:");
		expect(
			describeScheduleHuman({ kind: "once", runAtIso: "2026-05-01T09:00:00Z" }, "UTC", "tr"),
		).toContain("Tek sefer:");

		expect(describeScheduleHuman({ kind: "interval", everyMinutes: 30 }, "UTC", "en")).toBe(
			"Every 30 min",
		);
		expect(describeScheduleHuman({ kind: "interval", everyMinutes: 30 }, "UTC", "tr")).toBe(
			"Her 30 dakikada bir",
		);

		expect(
			describeScheduleHuman({ kind: "daily", localTime: "09:00" }, "Europe/Istanbul", "en"),
		).toBe("Daily at 09:00 (Europe/Istanbul)");
		expect(
			describeScheduleHuman({ kind: "daily", localTime: "09:00" }, "Europe/Istanbul", "tr"),
		).toBe("Her gün 09:00 (Europe/Istanbul)");

		expect(
			describeScheduleHuman(
				{ kind: "weekly", daysOfWeek: [1, 2, 3, 4, 5], localTime: "08:30" },
				"UTC",
				"en",
			),
		).toBe("Weekdays at 08:30 (UTC)");
		expect(
			describeScheduleHuman(
				{ kind: "weekly", daysOfWeek: [1, 2, 3, 4, 5], localTime: "08:30" },
				"UTC",
				"tr",
			),
		).toBe("Hafta içi 08:30 (UTC)");
		expect(
			describeScheduleHuman(
				{ kind: "weekly", daysOfWeek: [7, 1], localTime: "10:00" },
				"UTC",
				"tr",
			),
		).toBe("Pzt, Paz 10:00 (UTC)");

		expect(
			describeScheduleHuman(
				{ kind: "monthly", dayOfMonth: "last", localTime: "17:00" },
				"UTC",
				"en",
			),
		).toBe("Last day of month at 17:00 (UTC)");
		expect(
			describeScheduleHuman(
				{ kind: "monthly", dayOfMonth: "last", localTime: "17:00" },
				"UTC",
				"tr",
			),
		).toBe("Her ayın son günü 17:00 (UTC)");
		expect(
			describeScheduleHuman({ kind: "monthly", dayOfMonth: 15, localTime: "09:00" }, "UTC", "en"),
		).toBe("Monthly on day 15 at 09:00 (UTC)");
		expect(
			describeScheduleHuman({ kind: "monthly", dayOfMonth: 15, localTime: "09:00" }, "UTC", "tr"),
		).toBe("Her ayın 15. günü 09:00 (UTC)");

		expect(describeScheduleHuman({ kind: "cron", expression: "0 9 * * 1-5" }, "UTC", "en")).toBe(
			"Cron: 0 9 * * 1-5 (UTC)",
		);
		expect(describeScheduleHuman({ kind: "cron", expression: "0 9 * * 1-5" }, "UTC", "tr")).toBe(
			"Cron: 0 9 * * 1-5 (UTC)",
		);
	});
});

describe("scheduling Zod schemas", () => {
	it("validates cron expressions and interval floor in ScheduleSpecSchema", () => {
		expect(ScheduleSpecSchema.safeParse({ kind: "cron", expression: "0 9 * * 1-5" }).success).toBe(
			true,
		);
		expect(ScheduleSpecSchema.safeParse({ kind: "cron", expression: "99 9 * * *" }).success).toBe(
			false,
		);
		expect(ScheduleSpecSchema.safeParse({ kind: "interval", everyMinutes: 14 }).success).toBe(
			false,
		);
		expect(ScheduleSpecSchema.safeParse({ kind: "interval", everyMinutes: 15 }).success).toBe(true);
	});

	it("validates IANA timezones in Create/Update schemas and allows optional timeZone on chat body", () => {
		expect(
			CreateScheduleInputSchema.safeParse({
				title: "Daily Brief",
				prompt: "Summarize overdue tasks",
				accessMode: "read_only",
				schedule: { kind: "daily", localTime: "09:00" },
				timezone: "Europe/Istanbul",
			}).success,
		).toBe(true);

		expect(
			CreateScheduleInputSchema.safeParse({
				title: "Daily Brief",
				prompt: "Summarize overdue tasks",
				accessMode: "read_only",
				schedule: { kind: "daily", localTime: "09:00" },
				timezone: "Invalid/Zone",
			}).success,
		).toBe(false);

		expect(UpdateScheduleInputSchema.safeParse({}).success).toBe(false);
		expect(UpdateScheduleInputSchema.safeParse({ status: "paused" }).success).toBe(true);
		expect(ChatBodyOptionsSchema.safeParse({ timeZone: "Europe/Istanbul" }).success).toBe(true);
	});

	it("validates ToolScheduleSpecSchema once variants (delayMinutes, localDateTime, runAtIso)", () => {
		expect(ToolScheduleSpecSchema.safeParse({ kind: "once" }).success).toBe(false);
		expect(ToolScheduleSpecSchema.safeParse({ kind: "once", delayMinutes: 20 }).success).toBe(true);
		expect(ToolScheduleSpecSchema.safeParse({ kind: "once", delayMinutes: 0 }).success).toBe(false);
		expect(
			ToolScheduleSpecSchema.safeParse({ kind: "once", localDateTime: "2026-12-29T14:54" }).success,
		).toBe(true);
		expect(
			ToolScheduleSpecSchema.safeParse({ kind: "once", localDateTime: "2026-12-29T14:54:30" })
				.success,
		).toBe(true);
		expect(
			ToolScheduleSpecSchema.safeParse({ kind: "once", localDateTime: "2026-12-29T14:54Z" })
				.success,
		).toBe(false);
		expect(
			ToolScheduleSpecSchema.safeParse({ kind: "once", runAtIso: "2026-12-29T14:54:00+03:00" })
				.success,
		).toBe(true);
		expect(ToolScheduleSpecSchema.safeParse({ kind: "interval", everyMinutes: 14 }).success).toBe(
			false,
		);
		expect(ToolScheduleSpecSchema.safeParse({ kind: "interval", everyMinutes: 15 }).success).toBe(
			true,
		);
	});
});

describe("resolveZonedLocalDateTimeToIso & resolveToolScheduleSpec", () => {
	it("converts local wall-clock datetimes to canonical UTC ISO with seconds, DST, and calendar checks", () => {
		expect(resolveZonedLocalDateTimeToIso("2026-12-29T14:54", "Europe/Istanbul")).toBe(
			"2026-12-29T11:54:00.000Z",
		);
		expect(resolveZonedLocalDateTimeToIso("2026-12-29T14:54:45", "Europe/Istanbul")).toBe(
			"2026-12-29T11:54:45.000Z",
		);
		// DST spring-forward gap: 2026-03-08 02:30 in America/New_York shifts forward to 03:00 EDT (07:00Z)
		expect(resolveZonedLocalDateTimeToIso("2026-03-08T02:30", "America/New_York")).toBe(
			"2026-03-08T07:00:00.000Z",
		);
		// DST fall-back repeat: 2026-11-01 01:30 in America/New_York picks earlier occurrence (01:30 EDT = 05:30Z)
		expect(resolveZonedLocalDateTimeToIso("2026-11-01T01:30", "America/New_York")).toBe(
			"2026-11-01T05:30:00.000Z",
		);
		// Invalid calendar dates and invalid timezones return null
		expect(resolveZonedLocalDateTimeToIso("2026-02-30T14:30", "Europe/Istanbul")).toBeNull();
		expect(resolveZonedLocalDateTimeToIso("2026-02-29T09:00", "UTC")).toBeNull();
		expect(resolveZonedLocalDateTimeToIso("2028-02-29T09:00", "UTC")).toBe(
			"2028-02-29T09:00:00.000Z",
		);
		expect(resolveZonedLocalDateTimeToIso("2026-12-29T14:54", "Invalid/Zone")).toBeNull();
		expect(resolveZonedLocalDateTimeToIso("2026-12-29T14:54Z", "Europe/Istanbul")).toBeNull();
	});

	it("normalizes tool specs with priority delayMinutes > localDateTime > runAtIso and preserves bounds", () => {
		const now = new Date("2026-12-29T11:34:00.000Z");

		expect(
			resolveToolScheduleSpec(
				{ kind: "once", delayMinutes: 20, endsAtIso: "2027-01-01T00:00:00Z", maxRuns: 1 },
				"Europe/Istanbul",
				now,
			),
		).toEqual({
			kind: "once",
			runAtIso: "2026-12-29T11:54:00.000Z",
			endsAtIso: "2027-01-01T00:00:00Z",
			maxRuns: 1,
		});

		// Priority: delayMinutes wins over localDateTime and runAtIso
		expect(
			resolveToolScheduleSpec(
				{
					kind: "once",
					delayMinutes: 20,
					localDateTime: "2026-12-30T10:00",
					runAtIso: "2026-12-31T10:00:00Z",
				},
				"Europe/Istanbul",
				now,
			),
		).toEqual({ kind: "once", runAtIso: "2026-12-29T11:54:00.000Z" });

		// Priority: localDateTime wins over runAtIso
		expect(
			resolveToolScheduleSpec(
				{
					kind: "once",
					localDateTime: "2026-12-29T14:54",
					runAtIso: "2026-12-31T10:00:00Z",
				},
				"Europe/Istanbul",
				now,
			),
		).toEqual({ kind: "once", runAtIso: "2026-12-29T11:54:00.000Z" });

		// Fallback: runAtIso with numeric offset
		expect(
			resolveToolScheduleSpec(
				{ kind: "once", runAtIso: "2026-12-29T14:54:00+03:00" },
				"Europe/Istanbul",
				now,
			),
		).toEqual({ kind: "once", runAtIso: "2026-12-29T11:54:00.000Z" });

		// Invalid cases return null
		expect(resolveToolScheduleSpec({ kind: "once" }, "Europe/Istanbul", now)).toBeNull();
		expect(
			resolveToolScheduleSpec({ kind: "once", delayMinutes: 0 }, "Europe/Istanbul", now),
		).toBeNull();
		expect(
			resolveToolScheduleSpec(
				{ kind: "once", localDateTime: "2026-02-30T14:30" },
				"Europe/Istanbul",
				now,
			),
		).toBeNull();

		// Recurring passthrough
		const dailySpec = { kind: "daily" as const, localTime: "09:00" };
		expect(resolveToolScheduleSpec(dailySpec, "Europe/Istanbul", now)).toEqual(dailySpec);
	});
});
