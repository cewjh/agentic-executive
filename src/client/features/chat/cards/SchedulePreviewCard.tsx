import {
	ArrowUpRight,
	CalendarCheck,
	CheckCircle,
	Clock,
	Flask,
	Trash,
	XCircle,
} from "@phosphor-icons/react";
import { useState } from "react";
import { getBcp47 } from "../../../../shared/i18n/format";
import { isValidIanaTimeZone } from "../../../../shared/scheduling";
import type { HitlApprovalPayload } from "../../../../shared/types";
import { Badge, Button } from "../../../components/ui";
import * as m from "../../../paraglide/messages.js";
import { useLocale } from "../../../providers/LocaleProvider";

export interface SchedulePreviewCardProps {
	mode: "pending" | "settled";
	toolName: string;
	payload: HitlApprovalPayload | null;
	rawInput: Record<string, unknown>;
	rawOutput?: Record<string, unknown>;
	approvalState: "waiting" | "approved" | "denied" | "done" | "error";
	onRespond?: (approved: boolean) => void;
	onOpenAutomations?: () => void;
}

type ScheduleCardAction =
	"create" | "update" | "delete" | "pause" | "resume" | "run_now" | "dry_run";

function asRecord(val: unknown): Record<string, unknown> {
	return val && typeof val === "object" ? (val as Record<string, unknown>) : {};
}

function resolveScheduleAction(
	toolName: string,
	payload: HitlApprovalPayload | null,
	rawInput: Record<string, unknown>,
	rawOutput: Record<string, unknown>,
): ScheduleCardAction {
	if (payload?.code === "hitl_schedule_delete") return "delete";
	if (payload?.code === "hitl_schedule_update") return "update";
	if (payload?.code === "hitl_schedule_create") return "create";
	if (toolName === "schedule_manage") {
		const action =
			typeof rawOutput.action === "string"
				? rawOutput.action
				: typeof rawInput.action === "string"
					? rawInput.action
					: "";
		if (
			action === "update" ||
			action === "delete" ||
			action === "pause" ||
			action === "resume" ||
			action === "run_now" ||
			action === "dry_run"
		) {
			return action;
		}
	}
	return "create";
}

function formatUpcomingRun(iso: string, timeZone: string, bcp47: string): string {
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return iso;
	const safeTz = isValidIanaTimeZone(timeZone) ? timeZone : "UTC";
	return new Intl.DateTimeFormat(bcp47, {
		timeZone: safeTz,
		dateStyle: "medium",
		timeStyle: "short",
	}).format(parsed);
}

/**
 * Level-1 inline GenUI card for scheduled automation approvals and settled receipts.
 * Matches PlanPreviewCard tokens: OKLCH surface, hairline border, 3px left warn/danger rail,
 * zero drop shadow, max-w-[600px], >= 12px font floor, never auto-focuses destructive Approve.
 */
export function SchedulePreviewCard({
	mode,
	toolName,
	payload,
	rawInput,
	rawOutput = {},
	approvalState,
	onRespond,
	onOpenAutomations,
}: SchedulePreviewCardProps) {
	const { locale } = useLocale();
	const bcp47 = getBcp47(locale);
	const [submitting, setSubmitting] = useState(false);

	const preview = asRecord(payload?.preview);
	const outputJob = asRecord(rawOutput.job);
	const outputResult = asRecord(rawOutput.result);
	const patch = asRecord(preview.patch ?? rawInput.patch);
	const action = resolveScheduleAction(toolName, payload, rawInput, rawOutput);
	const isDelete = action === "delete";
	const isDryRun = action === "dry_run";
	const isPausedUpdate = action === "update" && patch.status === "paused";

	const rawTitle =
		(typeof outputJob.title === "string" && outputJob.title.trim()) ||
		(typeof preview.title === "string" && preview.title.trim()) ||
		(typeof preview.currentTitle === "string" && preview.currentTitle.trim()) ||
		(typeof payload?.params?.title === "string" && payload.params.title.trim()) ||
		(typeof rawInput.title === "string" && rawInput.title.trim()) ||
		(typeof patch.title === "string" && patch.title.trim()) ||
		"";
	const title = rawTitle || m.chat_card_schedule_fallback_title();

	const jobId =
		(typeof outputJob.id === "string" && outputJob.id) ||
		(typeof rawOutput.jobId === "string" && rawOutput.jobId) ||
		(typeof preview.jobId === "string" && preview.jobId) ||
		(typeof payload?.params?.jobId === "string" && payload.params.jobId) ||
		(typeof rawInput.jobId === "string" && rawInput.jobId) ||
		"";

	const accessMode =
		preview.accessMode === "read_write" || preview.accessMode === "read_only"
			? preview.accessMode
			: outputJob.accessMode === "read_write" || outputJob.accessMode === "read_only"
				? outputJob.accessMode
				: rawInput.accessMode === "read_write" || rawInput.accessMode === "read_only"
					? rawInput.accessMode
					: "read_only";

	const rawTimezone =
		(typeof preview.timezone === "string" && preview.timezone.trim()) ||
		(typeof outputJob.timezone === "string" && outputJob.timezone.trim()) ||
		(typeof payload?.params?.timezone === "string" && payload.params.timezone.trim()) ||
		(typeof rawInput.timezone === "string" && rawInput.timezone.trim()) ||
		"UTC";
	const timezone = isValidIanaTimeZone(rawTimezone) ? rawTimezone : "UTC";

	const humanSchedule =
		(typeof preview.humanSchedule === "string" && preview.humanSchedule.trim()) ||
		(typeof rawOutput.humanSchedule === "string" && rawOutput.humanSchedule.trim()) ||
		(typeof outputJob.humanSchedule === "string" && outputJob.humanSchedule.trim()) ||
		(typeof preview.currentHumanSchedule === "string" && preview.currentHumanSchedule.trim()) ||
		"";

	const rawRuns = Array.isArray(preview.upcomingRuns)
		? preview.upcomingRuns
		: Array.isArray(rawOutput.upcomingRuns)
			? rawOutput.upcomingRuns
			: Array.isArray(outputJob.upcomingRuns)
				? outputJob.upcomingRuns
				: [];
	const runCounts = new Map<string, number>();
	const upcomingRunItems = rawRuns
		.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
		.slice(0, 3)
		.map((iso) => {
			const occurrence = (runCounts.get(iso) ?? 0) + 1;
			runCounts.set(iso, occurrence);
			return { key: `${iso}#${occurrence}`, iso };
		});

	const promptText =
		(typeof preview.prompt === "string" && preview.prompt.trim()) ||
		(typeof patch.prompt === "string" && patch.prompt.trim()) ||
		(typeof rawInput.prompt === "string" && rawInput.prompt.trim()) ||
		"";

	const settled = mode === "settled" || approvalState !== "waiting";

	const handleDecision = (approved: boolean) => {
		if (settled || submitting || !onRespond) return;
		setSubmitting(true);
		onRespond(approved);
	};

	if (mode === "settled") {
		const isDenied = approvalState === "denied";
		const isFailed = approvalState === "error" || rawOutput.ok === false;
		const isSkipped = !isDenied && !isFailed && outputResult.skipped === true;
		const dryRunSummary =
			isDryRun && typeof outputResult.summaryMarkdown === "string"
				? outputResult.summaryMarkdown.trim()
				: "";
		const dryRunSkipReason =
			isDryRun && typeof outputResult.skipReason === "string" ? outputResult.skipReason.trim() : "";

		const summary = isDenied
			? m.chat_card_schedule_declined()
			: isFailed
				? (typeof rawOutput.message === "string" && rawOutput.message.trim()) ||
					m.chat_card_schedule_failed()
				: action === "create"
					? m.chat_card_schedule_created({ title })
					: action === "update"
						? m.chat_card_schedule_updated({ title })
						: action === "delete"
							? m.chat_card_schedule_deleted()
							: action === "pause"
								? m.chat_card_schedule_paused({ title })
								: action === "resume"
									? m.chat_card_schedule_resumed({ title })
									: action === "dry_run"
										? m.chat_card_schedule_dry_run({ title })
										: isSkipped
											? m.chat_card_schedule_ran_skipped({ title })
											: m.chat_card_schedule_ran({ title });

		return (
			<article
				className="flex w-full max-w-[600px] flex-col gap-2 rounded-[10px] border px-3.5 py-2.5 text-[13px]"
				style={{
					backgroundColor: "var(--bg-surface)",
					borderColor: "var(--border-hairline)",
				}}
			>
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex min-w-0 items-center gap-2">
						{isDenied || isFailed ? (
							<XCircle
								size={15}
								weight="regular"
								aria-hidden="true"
								style={{
									color: isFailed ? "var(--status-danger)" : "var(--ink-muted)",
									flexShrink: 0,
								}}
							/>
						) : isDryRun ? (
							<Flask
								size={15}
								weight="regular"
								aria-hidden="true"
								style={{ color: "var(--accent-primary)", flexShrink: 0 }}
							/>
						) : (
							<CheckCircle
								size={15}
								weight="regular"
								aria-hidden="true"
								style={{ color: "var(--status-safe)", flexShrink: 0 }}
							/>
						)}
						<span
							className="min-w-0 break-words"
							style={{
								color: isFailed
									? "var(--status-danger)"
									: isDenied
										? "var(--ink-muted)"
										: "var(--ink-primary)",
							}}
						>
							{summary}
						</span>
						{isDryRun && !isFailed && !isDenied && (
							<Badge tone="accent">{m.auto_dry_run_badge()}</Badge>
						)}
					</div>

					{onOpenAutomations && (
						<Button size="sm" variant="ghost" onClick={onOpenAutomations}>
							{m.chat_card_open_automations()}
							<ArrowUpRight size={13} weight="regular" aria-hidden="true" />
						</Button>
					)}
				</div>

				{isDryRun && !isFailed && !isDenied && (
					<div
						className="flex flex-col gap-1 rounded-[8px] border px-2.5 py-2 text-[12px]"
						style={{
							backgroundColor: "var(--bg-canvas)",
							borderColor: "var(--border-hairline)",
							color: "var(--ink-secondary)",
						}}
					>
						<p>{m.auto_dry_run_notice()}</p>
						{isSkipped ? (
							<p style={{ color: "var(--ink-muted)" }}>
								{dryRunSkipReason || m.auto_dry_run_skipped()}
							</p>
						) : (
							dryRunSummary && (
								<p className="line-clamp-3 break-words" style={{ color: "var(--ink-primary)" }}>
									{dryRunSummary}
								</p>
							)
						)}
					</div>
				)}
			</article>
		);
	}

	const headerTitle = isDelete
		? m.chat_hitl_schedule_delete_title()
		: action === "update"
			? m.chat_hitl_schedule_update_title()
			: m.chat_hitl_schedule_create_title();

	return (
		<article
			className="flex w-full max-w-[600px] flex-col gap-3 rounded-[10px] border p-4"
			style={{
				backgroundColor: "var(--bg-surface)",
				borderColor: isDelete
					? "color-mix(in oklch, var(--status-danger) 30%, var(--border-hairline))"
					: "var(--border-hairline)",
				borderLeft: isDelete ? "var(--hitl-tier3-rail)" : "var(--hitl-tier2-rail)",
			}}
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex min-w-0 items-center gap-2">
					{isDelete ? (
						<Trash
							size={16}
							weight="regular"
							aria-hidden="true"
							style={{ color: "var(--status-danger)", flexShrink: 0 }}
						/>
					) : (
						<CalendarCheck
							size={16}
							weight="regular"
							aria-hidden="true"
							style={{ color: "var(--status-warn)", flexShrink: 0 }}
						/>
					)}
					<h4 className="text-[14px] font-medium" style={{ color: "var(--ink-primary)" }}>
						{headerTitle}
					</h4>
				</div>
				<Badge tone={accessMode === "read_write" ? "warn" : "neutral"}>
					{accessMode === "read_write" ? m.auto_access_read_write() : m.auto_access_read_only()}
				</Badge>
			</div>

			<div className="flex flex-col gap-1.5">
				<p
					className="break-words text-[13.5px] font-medium"
					style={{ color: "var(--ink-primary)" }}
				>
					{title}
				</p>
				<div className="flex flex-wrap items-center gap-2 text-[12px]">
					{humanSchedule && (
						<span
							className="inline-flex items-center gap-1"
							style={{ color: "var(--ink-secondary)" }}
						>
							<Clock size={13} weight="regular" aria-hidden="true" />
							<span className="break-words">{humanSchedule}</span>
						</span>
					)}
					<Badge tone="neutral" mono>
						{timezone}
					</Badge>
					{jobId && isDelete && (
						<span className="font-mono text-[12px]" style={{ color: "var(--ink-muted)" }}>
							{m.chat_hitl_schedule_job_id({ id: jobId })}
						</span>
					)}
				</div>
			</div>

			{!isDelete && (
				<div
					className="flex flex-col gap-1.5 rounded-[8px] border p-2.5 text-[12px]"
					style={{
						backgroundColor: "var(--bg-canvas)",
						borderColor: "var(--border-hairline)",
					}}
				>
					<span className="font-medium" style={{ color: "var(--ink-secondary)" }}>
						{m.auto_editor_preview_heading()}
					</span>
					{isPausedUpdate && (
						<p style={{ color: "var(--ink-muted)" }}>{m.chat_hitl_schedule_paused_note()}</p>
					)}
					{upcomingRunItems.length > 0 ? (
						<ul
							className="flex flex-col gap-1 tabular-nums"
							style={{ color: "var(--ink-primary)" }}
						>
							{upcomingRunItems.map((item) => (
								<li key={item.key}>{formatUpcomingRun(item.iso, timezone, bcp47)}</li>
							))}
						</ul>
					) : (
						<p style={{ color: "var(--ink-muted)" }}>{m.chat_hitl_schedule_no_runs()}</p>
					)}
				</div>
			)}

			{promptText && (
				<div className="flex flex-col gap-1 text-[12.5px]">
					<span className="text-[12px] font-medium" style={{ color: "var(--ink-muted)" }}>
						{m.chat_hitl_schedule_prompt_label()}
					</span>
					<p className="line-clamp-3 break-words" style={{ color: "var(--ink-secondary)" }}>
						{promptText}
					</p>
				</div>
			)}

			{isDelete && (
				<p className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
					{m.chat_hitl_schedule_delete_note()}
				</p>
			)}

			{settled ? (
				<div
					className="flex items-center gap-2 text-[12.5px] font-medium"
					style={{
						color:
							approvalState === "error"
								? "var(--status-danger)"
								: approvalState === "denied"
									? "var(--ink-muted)"
									: "var(--status-safe)",
					}}
				>
					{approvalState === "denied" || approvalState === "error" ? (
						<XCircle size={15} weight="regular" aria-hidden="true" />
					) : (
						<CheckCircle size={15} weight="regular" aria-hidden="true" />
					)}
					<span>
						{approvalState === "error"
							? m.chat_card_receipt_failed()
							: approvalState === "denied"
								? m.chat_card_receipt_declined()
								: m.chat_card_receipt_approved()}
					</span>
				</div>
			) : (
				<div className="flex flex-wrap justify-end gap-2">
					<Button
						size="sm"
						variant="secondary"
						disabled={submitting}
						onClick={() => handleDecision(false)}
					>
						{m.chat_hitl_bulk_decline()}
					</Button>
					<Button
						size="sm"
						variant={isDelete ? "danger" : "primary"}
						disabled={submitting}
						onClick={() => handleDecision(true)}
					>
						{isDelete ? m.chat_hitl_schedule_delete_approve() : m.chat_hitl_approve()}
					</Button>
				</div>
			)}
		</article>
	);
}
