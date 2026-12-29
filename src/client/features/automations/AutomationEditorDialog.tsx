import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { type Locale, MIN_SCHEDULE_INTERVAL_MINUTES } from "../../../shared/constants";
import { getBcp47 } from "../../../shared/i18n/format";
import {
	computeUpcomingRuns,
	isValidIanaTimeZone,
	parseCronExpression,
} from "../../../shared/scheduling";
import type {
	CreateScheduleInput,
	ScheduleAccessMode,
	ScheduledJob,
	ScheduleSpec,
	UpdateScheduleInput,
} from "../../../shared/types";
import { Button, Dialog, Input, Select, Textarea } from "../../components/ui";
import * as m from "../../paraglide/messages.js";
import { useLocale } from "../../providers/LocaleProvider";

const COMMON_TIMEZONES = [
	"UTC",
	"Europe/Istanbul",
	"Europe/London",
	"Europe/Berlin",
	"Europe/Paris",
	"America/New_York",
	"America/Chicago",
	"America/Denver",
	"America/Los_Angeles",
	"Asia/Dubai",
	"Asia/Singapore",
	"Asia/Tokyo",
	"Australia/Sydney",
] as const;

type ScheduleKind = ScheduleSpec["kind"];

function detectBrowserTimeZone(): string {
	try {
		const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
		return isValidIanaTimeZone(tz) ? tz : "UTC";
	} catch {
		return "UTC";
	}
}

function getTzOffsetMs(utcMs: number, timeZone: string): number {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		hourCycle: "h23",
	}).formatToParts(new Date(utcMs));
	const pick = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
	const asUtc = Date.UTC(
		pick("year"),
		pick("month") - 1,
		pick("day"),
		pick("hour") % 24,
		pick("minute"),
		pick("second"),
	);
	return asUtc - utcMs;
}

function zonedDateTimeLocalToIso(localValue: string, timeZone: string): string | null {
	const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(localValue);
	if (!match || !isValidIanaTimeZone(timeZone)) return null;
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	const hour = Number(match[4]);
	const minute = Number(match[5]);
	const wallUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
	const guess = wallUtc - getTzOffsetMs(wallUtc, timeZone);
	const refined = wallUtc - getTzOffsetMs(guess, timeZone);
	return new Date(refined).toISOString();
}

function isoToZonedDateTimeLocal(iso: string, timeZone: string): string {
	const ms = Date.parse(iso);
	if (Number.isNaN(ms)) return "";
	const safeTz = isValidIanaTimeZone(timeZone) ? timeZone : "UTC";
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone: safeTz,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
	}).formatToParts(new Date(ms));
	const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
	const hh = String(Number(pick("hour")) % 24).padStart(2, "0");
	return `${pick("year")}-${pick("month")}-${pick("day")}T${hh}:${pick("minute")}`;
}

function defaultOnceLocalValue(timeZone: string): string {
	const oneHourAhead = new Date(Date.now() + 60 * 60 * 1000);
	return isoToZonedDateTimeLocal(oneHourAhead.toISOString(), timeZone);
}

export interface AutomationEditorDialogProps {
	open: boolean;
	job: ScheduledJob | null;
	minIntervalMinutes?: number;
	onClose: () => void;
	onCreate: (input: CreateScheduleInput) => Promise<void>;
	onUpdate: (id: string, patch: UpdateScheduleInput) => Promise<void>;
}

export function AutomationEditorDialog({
	open,
	job,
	minIntervalMinutes = MIN_SCHEDULE_INTERVAL_MINUTES,
	onClose,
	onCreate,
	onUpdate,
}: AutomationEditorDialogProps) {
	const { locale: uiLocale } = useLocale();
	const browserTz = useMemo(() => detectBrowserTimeZone(), []);

	const timezoneOptions = useMemo(() => {
		const list = new Set<string>([browserTz, ...COMMON_TIMEZONES]);
		if (job?.timezone && isValidIanaTimeZone(job.timezone)) {
			list.add(job.timezone);
		}
		return [...list];
	}, [browserTz, job?.timezone]);

	const [title, setTitle] = useState("");
	const [prompt, setPrompt] = useState("");
	const [accessMode, setAccessMode] = useState<ScheduleAccessMode>("read_only");
	const [kind, setKind] = useState<ScheduleKind>("daily");
	const [onceLocal, setOnceLocal] = useState("");
	const [everyMinutes, setEveryMinutes] = useState(60);
	const [localTime, setLocalTime] = useState("09:00");
	const [daysOfWeek, setDaysOfWeek] = useState<number[]>([1, 2, 3, 4, 5]);
	const [dayOfMonth, setDayOfMonth] = useState<number | "last">(1);
	const [cronExpr, setCronExpr] = useState("0 9 * * 1-5");
	const [timezone, setTimezone] = useState(browserTz);
	const [reportLocale, setReportLocale] = useState<Locale>(uiLocale);
	const [endsAtLocal, setEndsAtLocal] = useState("");
	const [maxRunsText, setMaxRunsText] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		if (!open) return;
		setError(null);
		if (job) {
			const tz = isValidIanaTimeZone(job.timezone) ? job.timezone : browserTz;
			setTitle(job.title);
			setPrompt(job.prompt);
			setAccessMode(job.accessMode);
			setKind(job.schedule.kind);
			setTimezone(tz);
			setReportLocale(job.locale);
			setEndsAtLocal(
				job.schedule.endsAtIso ? isoToZonedDateTimeLocal(job.schedule.endsAtIso, tz) : "",
			);
			setMaxRunsText(job.schedule.maxRuns != null ? String(job.schedule.maxRuns) : "");
			switch (job.schedule.kind) {
				case "once":
					setOnceLocal(isoToZonedDateTimeLocal(job.schedule.runAtIso, tz));
					break;
				case "interval":
					setEveryMinutes(job.schedule.everyMinutes);
					break;
				case "daily":
					setLocalTime(job.schedule.localTime);
					break;
				case "weekly":
					setDaysOfWeek([...job.schedule.daysOfWeek]);
					setLocalTime(job.schedule.localTime);
					break;
				case "monthly":
					setDayOfMonth(job.schedule.dayOfMonth);
					setLocalTime(job.schedule.localTime);
					break;
				case "cron":
					setCronExpr(job.schedule.expression);
					break;
			}
		} else {
			setTitle("");
			setPrompt("");
			setAccessMode("read_only");
			setKind("daily");
			setTimezone(browserTz);
			setReportLocale(uiLocale);
			setOnceLocal(defaultOnceLocalValue(browserTz));
			setEveryMinutes(60);
			setLocalTime("09:00");
			setDaysOfWeek([1, 2, 3, 4, 5]);
			setDayOfMonth(1);
			setCronExpr("0 9 * * 1-5");
			setEndsAtLocal("");
			setMaxRunsText("");
		}
	}, [open, job, browserTz, uiLocale]);

	const buildSpec = useCallback((): { spec: ScheduleSpec | null; errorMsg: string | null } => {
		let endsAtIso: string | null = null;
		if (endsAtLocal.trim()) {
			const parsedEnd = zonedDateTimeLocalToIso(endsAtLocal.trim(), timezone);
			if (!parsedEnd) return { spec: null, errorMsg: m.auto_editor_error_ends_at() };
			endsAtIso = parsedEnd;
		}

		let maxRuns: number | null = null;
		if (maxRunsText.trim()) {
			const num = Number(maxRunsText.trim());
			if (!Number.isInteger(num) || num < 1 || num > 10_000) {
				return { spec: null, errorMsg: m.auto_editor_error_max_runs() };
			}
			maxRuns = num;
		}

		const bounds = {
			...(endsAtIso ? { endsAtIso } : { endsAtIso: null }),
			...(maxRuns !== null ? { maxRuns } : { maxRuns: null }),
		};

		switch (kind) {
			case "once": {
				const runAtIso = zonedDateTimeLocalToIso(onceLocal, timezone);
				if (!runAtIso || Date.parse(runAtIso) <= Date.now()) {
					return { spec: null, errorMsg: m.auto_editor_error_once_future() };
				}
				return { spec: { kind: "once", runAtIso, ...bounds }, errorMsg: null };
			}
			case "interval": {
				if (
					!Number.isInteger(everyMinutes) ||
					everyMinutes < minIntervalMinutes ||
					everyMinutes > 43_200
				) {
					return {
						spec: null,
						errorMsg: m.auto_editor_error_interval_range({ min: minIntervalMinutes }),
					};
				}
				return { spec: { kind: "interval", everyMinutes, ...bounds }, errorMsg: null };
			}
			case "daily":
				return { spec: { kind: "daily", localTime, ...bounds }, errorMsg: null };
			case "weekly": {
				if (daysOfWeek.length === 0) {
					return { spec: null, errorMsg: m.auto_editor_error_weekdays_required() };
				}
				return {
					spec: {
						kind: "weekly",
						daysOfWeek: [...daysOfWeek].sort((a, b) => a - b),
						localTime,
						...bounds,
					},
					errorMsg: null,
				};
			}
			case "monthly":
				return { spec: { kind: "monthly", dayOfMonth, localTime, ...bounds }, errorMsg: null };
			case "cron": {
				const trimmed = cronExpr.trim();
				if (!parseCronExpression(trimmed)) {
					return { spec: null, errorMsg: m.auto_editor_error_cron_invalid() };
				}
				return { spec: { kind: "cron", expression: trimmed, ...bounds }, errorMsg: null };
			}
		}
	}, [
		kind,
		onceLocal,
		everyMinutes,
		localTime,
		daysOfWeek,
		dayOfMonth,
		cronExpr,
		timezone,
		endsAtLocal,
		maxRunsText,
		minIntervalMinutes,
	]);

	const preview = useMemo(() => {
		if (!isValidIanaTimeZone(timezone)) {
			return { runs: [] as string[], errorMsg: m.auto_editor_error_timezone_invalid() };
		}
		const { spec, errorMsg } = buildSpec();
		if (!spec) {
			return { runs: [] as string[], errorMsg };
		}
		try {
			const runs = computeUpcomingRuns(spec, timezone, new Date(), 3, 0);
			return { runs, errorMsg: runs.length === 0 ? m.auto_editor_preview_empty() : null };
		} catch {
			return { runs: [] as string[], errorMsg: m.auto_editor_preview_empty() };
		}
	}, [timezone, buildSpec]);

	const previewFormatter = useMemo(() => {
		const safeTz = isValidIanaTimeZone(timezone) ? timezone : "UTC";
		return new Intl.DateTimeFormat(getBcp47(uiLocale), {
			timeZone: safeTz,
			weekday: "short",
			year: "numeric",
			month: "short",
			day: "numeric",
			hour: "2-digit",
			minute: "2-digit",
			hourCycle: "h23",
		});
	}, [timezone, uiLocale]);

	const weekdayItems = [
		{ id: 1, label: m.auto_editor_day_mon() },
		{ id: 2, label: m.auto_editor_day_tue() },
		{ id: 3, label: m.auto_editor_day_wed() },
		{ id: 4, label: m.auto_editor_day_thu() },
		{ id: 5, label: m.auto_editor_day_fri() },
		{ id: 6, label: m.auto_editor_day_sat() },
		{ id: 7, label: m.auto_editor_day_sun() },
	];

	const toggleWeekday = (day: number) => {
		setDaysOfWeek((prev) => {
			if (prev.includes(day)) {
				if (prev.length === 1) return prev;
				return prev.filter((d) => d !== day);
			}
			return [...prev, day].sort((a, b) => a - b);
		});
	};

	const handleSubmit = async (e: FormEvent) => {
		e.preventDefault();
		setError(null);
		if (!title.trim()) {
			setError(m.auto_editor_error_title_required());
			return;
		}
		if (!prompt.trim()) {
			setError(m.auto_editor_error_prompt_required());
			return;
		}
		if (!isValidIanaTimeZone(timezone)) {
			setError(m.auto_editor_error_timezone_invalid());
			return;
		}
		const { spec, errorMsg } = buildSpec();
		if (!spec) {
			setError(errorMsg ?? m.auto_editor_preview_empty());
			return;
		}

		setSaving(true);
		try {
			if (job) {
				await onUpdate(job.id, {
					title: title.trim(),
					prompt: prompt.trim(),
					accessMode,
					schedule: spec,
					timezone,
					locale: reportLocale,
				});
			} else {
				await onCreate({
					title: title.trim(),
					prompt: prompt.trim(),
					accessMode,
					schedule: spec,
					timezone,
					locale: reportLocale,
				});
			}
			onClose();
		} catch (err) {
			setError(err instanceof Error ? err.message : m.common_error_generic());
		} finally {
			setSaving(false);
		}
	};

	return (
		<Dialog
			open={open}
			onClose={() => {
				if (!saving) onClose();
			}}
			title={job ? m.auto_editor_edit_title() : m.auto_editor_create_title()}
			closeLabel={m.common_close()}
			maxWidth="620px"
		>
			<form
				onSubmit={(e) => void handleSubmit(e)}
				className="flex max-h-[78vh] flex-col gap-4 overflow-y-auto pr-1"
			>
				<Input
					id="auto-title"
					label={m.auto_editor_field_title()}
					placeholder={m.auto_editor_field_title_placeholder()}
					value={title}
					maxLength={120}
					onChange={(e) => setTitle(e.target.value)}
				/>

				<Textarea
					id="auto-prompt"
					label={m.auto_editor_field_prompt()}
					placeholder={m.auto_editor_field_prompt_placeholder()}
					value={prompt}
					maxLength={4000}
					rows={3}
					onChange={(e) => setPrompt(e.target.value)}
				/>

				<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
					<div className="flex flex-col gap-1.5">
						<Select
							id="auto-access"
							label={m.auto_editor_field_access()}
							value={accessMode}
							onChange={(e) => setAccessMode(e.target.value as ScheduleAccessMode)}
						>
							<option value="read_only">{m.auto_access_read_only()}</option>
							<option value="read_write">{m.auto_access_read_write()}</option>
						</Select>
						<p className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
							{accessMode === "read_only"
								? m.auto_access_read_only_hint()
								: m.auto_access_read_write_hint()}
						</p>
					</div>

					<Select
						id="auto-locale"
						label={m.auto_editor_field_locale()}
						value={reportLocale}
						onChange={(e) => setReportLocale(e.target.value as Locale)}
					>
						<option value="en">English (EN)</option>
						<option value="tr">Türkçe (TR)</option>
					</Select>
				</div>

				{/* Schedule Kind + Timezone */}
				<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
					<Select
						id="auto-kind"
						label={m.auto_editor_field_kind()}
						value={kind}
						onChange={(e) => {
							const nextKind = e.target.value as ScheduleKind;
							setKind(nextKind);
							if (nextKind === "once" && !onceLocal) {
								setOnceLocal(defaultOnceLocalValue(timezone));
							}
						}}
					>
						<option value="once">{m.auto_editor_kind_once()}</option>
						<option value="interval">{m.auto_editor_kind_interval()}</option>
						<option value="daily">{m.auto_editor_kind_daily()}</option>
						<option value="weekly">{m.auto_editor_kind_weekly()}</option>
						<option value="monthly">{m.auto_editor_kind_monthly()}</option>
						<option value="cron">{m.auto_editor_kind_cron()}</option>
					</Select>

					<Select
						id="auto-timezone"
						label={m.auto_editor_field_timezone()}
						value={timezone}
						onChange={(e) => setTimezone(e.target.value)}
					>
						{timezoneOptions.map((tz) => (
							<option key={tz} value={tz}>
								{tz}
							</option>
						))}
					</Select>
				</div>

				{/* Tailored Schedule Controls */}
				{kind === "once" && (
					<Input
						id="auto-once"
						type="datetime-local"
						label={m.auto_editor_field_run_at()}
						value={onceLocal}
						onChange={(e) => setOnceLocal(e.target.value)}
					/>
				)}

				{kind === "interval" && (
					<div className="flex flex-col gap-1">
						<Input
							id="auto-interval"
							type="number"
							min={minIntervalMinutes}
							max={43200}
							step={1}
							label={m.auto_editor_field_interval_minutes()}
							value={String(everyMinutes)}
							onChange={(e) => setEveryMinutes(Number(e.target.value))}
						/>
						<p className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
							{m.auto_editor_field_interval_hint({ min: minIntervalMinutes })}
						</p>
					</div>
				)}

				{(kind === "daily" || kind === "weekly" || kind === "monthly") && (
					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<Input
							id="auto-local-time"
							type="time"
							label={m.auto_editor_field_local_time()}
							value={localTime}
							onChange={(e) => setLocalTime(e.target.value)}
						/>
						{kind === "monthly" && (
							<Select
								id="auto-dom"
								label={m.auto_editor_field_day_of_month()}
								value={String(dayOfMonth)}
								onChange={(e) =>
									setDayOfMonth(e.target.value === "last" ? "last" : Number(e.target.value))
								}
							>
								{Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
									<option key={d} value={String(d)}>
										{d}
									</option>
								))}
								<option value="last">{m.auto_editor_day_last()}</option>
							</Select>
						)}
					</div>
				)}

				{kind === "weekly" && (
					<fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
						<legend className="text-[12px] font-medium" style={{ color: "var(--ink-secondary)" }}>
							{m.auto_editor_field_weekdays()}
						</legend>
						<div className="flex flex-wrap gap-1.5 pt-1">
							{weekdayItems.map((day) => {
								const selected = daysOfWeek.includes(day.id);
								return (
									<button
										key={day.id}
										type="button"
										aria-pressed={selected}
										onClick={() => toggleWeekday(day.id)}
										className="cursor-pointer rounded-[6px] border px-2.5 py-1.5 text-[12px] font-medium transition-[background-color,border-color,color] duration-150"
										style={{
											backgroundColor: selected
												? "var(--accent-primary-soft)"
												: "var(--bg-surface)",
											borderColor: selected ? "var(--accent-primary)" : "var(--border-strong)",
											color: selected ? "var(--accent-primary)" : "var(--ink-secondary)",
										}}
									>
										{day.label}
									</button>
								);
							})}
						</div>
					</fieldset>
				)}

				{kind === "cron" && (
					<div className="flex flex-col gap-1">
						<Input
							id="auto-cron"
							label={m.auto_editor_field_cron()}
							value={cronExpr}
							className="font-mono"
							onChange={(e) => setCronExpr(e.target.value)}
						/>
						<p className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
							{m.auto_editor_field_cron_hint()}
						</p>
					</div>
				)}

				{/* Optional Bounds */}
				<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
					<Input
						id="auto-ends-at"
						type="datetime-local"
						label={m.auto_editor_field_ends_at()}
						value={endsAtLocal}
						onChange={(e) => setEndsAtLocal(e.target.value)}
					/>
					<Input
						id="auto-max-runs"
						type="number"
						min={1}
						max={10000}
						step={1}
						label={m.auto_editor_field_max_runs()}
						value={maxRunsText}
						onChange={(e) => setMaxRunsText(e.target.value)}
					/>
				</div>

				{/* Live Next 3 Runs Preview */}
				<div
					className="flex flex-col gap-1.5 rounded-[8px] border p-3"
					style={{
						backgroundColor: "var(--bg-canvas)",
						borderColor: "var(--border-hairline)",
					}}
				>
					<div className="flex items-center justify-between gap-2">
						<span className="text-[12px] font-medium" style={{ color: "var(--ink-secondary)" }}>
							{m.auto_editor_preview_heading()}
						</span>
						<span className="font-mono text-[12px]" style={{ color: "var(--ink-muted)" }}>
							{timezone}
						</span>
					</div>
					{preview.errorMsg ? (
						<p className="text-[12px]" style={{ color: "var(--status-warn)" }}>
							{preview.errorMsg}
						</p>
					) : (
						<ul className="m-0 flex list-none flex-col gap-1 p-0">
							{preview.runs.map((iso) => (
								<li
									key={iso}
									className="font-mono text-[12px] tabular-nums"
									style={{ color: "var(--ink-primary)" }}
								>
									{previewFormatter.format(new Date(iso))}
								</li>
							))}
						</ul>
					)}
				</div>

				{error && (
					<p className="text-[13px]" role="alert" style={{ color: "var(--status-danger)" }}>
						{error}
					</p>
				)}

				<div
					className="flex items-center justify-end gap-2 border-t pt-3"
					style={{ borderColor: "var(--border-hairline)" }}
				>
					<Button variant="secondary" disabled={saving} onClick={onClose}>
						{m.common_cancel()}
					</Button>
					<Button type="submit" variant="primary" disabled={saving}>
						{job ? m.common_save() : m.common_create()}
					</Button>
				</div>
			</form>
		</Dialog>
	);
}
