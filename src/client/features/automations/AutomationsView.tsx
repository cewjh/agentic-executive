import {
	CaretDown,
	CaretUp,
	ClockClockwise,
	Flask,
	Pause,
	PencilSimple,
	Play,
	Plus,
	Trash,
	WarningCircle,
} from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { getBcp47 } from "../../../shared/i18n/format";
import { describeScheduleHuman, isValidIanaTimeZone } from "../../../shared/scheduling";
import type {
	CreateScheduleInput,
	JobRun,
	JobRunStatus,
	ScheduledJob,
	ScheduleStatus,
	ScheduleTriggerType,
	UpdateScheduleInput,
} from "../../../shared/types";
import {
	AlertDialog,
	Badge,
	type BadgeTone,
	Button,
	Dialog,
	EmptyState,
} from "../../components/ui";
import { fetchScheduleDetail, type ScheduleRunResult } from "../../lib/api";
import * as m from "../../paraglide/messages.js";
import { useLocale } from "../../providers/LocaleProvider";
import { ChatMarkdown } from "../chat/ChatMarkdown";
import { AutomationEditorDialog } from "./AutomationEditorDialog";

export interface AutomationsViewProps {
	schedules: readonly ScheduledJob[];
	maxActiveSchedules: number;
	minIntervalMinutes: number;
	onCreate: (input: CreateScheduleInput) => Promise<void>;
	onUpdate: (id: string, patch: UpdateScheduleInput) => Promise<void>;
	onDelete: (job: ScheduledJob) => Promise<void>;
	onToggleStatus: (job: ScheduledJob) => Promise<void>;
	onRunNow: (job: ScheduledJob) => Promise<ScheduleRunResult | null>;
	onDryRun: (job: ScheduledJob) => Promise<ScheduleRunResult | null>;
}

function statusLabel(status: ScheduleStatus): string {
	switch (status) {
		case "active":
			return m.auto_status_active();
		case "paused":
			return m.auto_status_paused();
		case "completed":
			return m.auto_status_completed();
		case "auto_paused":
			return m.auto_status_auto_paused();
	}
}

function statusTone(status: ScheduleStatus): BadgeTone {
	switch (status) {
		case "active":
			return "safe";
		case "paused":
			return "neutral";
		case "completed":
			return "accent";
		case "auto_paused":
			return "danger";
	}
}

function runStatusLabel(status: JobRunStatus): string {
	switch (status) {
		case "running":
			return m.auto_history_status_running();
		case "completed":
			return m.auto_history_status_completed();
		case "skipped":
			return m.auto_history_status_skipped();
		case "failed":
			return m.auto_history_status_failed();
	}
}

function runStatusTone(status: JobRunStatus): BadgeTone {
	switch (status) {
		case "running":
			return "accent";
		case "completed":
			return "safe";
		case "skipped":
			return "neutral";
		case "failed":
			return "danger";
	}
}

function triggerLabel(trigger: ScheduleTriggerType): string {
	switch (trigger) {
		case "scheduled":
			return m.auto_history_trigger_scheduled();
		case "manual":
			return m.auto_history_trigger_manual();
		case "dry_run":
			return m.auto_history_trigger_dry_run();
	}
}

function formatZonedTime(iso: string, timeZone: string, bcp47: string): string {
	const safeTz = isValidIanaTimeZone(timeZone) ? timeZone : "UTC";
	return `${new Intl.DateTimeFormat(bcp47, {
		timeZone: safeTz,
		dateStyle: "medium",
		timeStyle: "short",
	}).format(new Date(iso))} (${safeTz})`;
}

export function AutomationsView({
	schedules,
	maxActiveSchedules,
	minIntervalMinutes,
	onCreate,
	onUpdate,
	onDelete,
	onToggleStatus,
	onRunNow,
	onDryRun,
}: AutomationsViewProps) {
	const { locale } = useLocale();
	const bcp47 = getBcp47(locale);

	const [editorOpen, setEditorOpen] = useState(false);
	const [editingJob, setEditingJob] = useState<ScheduledJob | null>(null);
	const [deletingJob, setDeletingJob] = useState<ScheduledJob | null>(null);
	const [deletingBusy, setDeletingBusy] = useState(false);

	const [busyToggleId, setBusyToggleId] = useState<string | null>(null);
	const [busyRunId, setBusyRunId] = useState<string | null>(null);
	const [busyDryRunId, setBusyDryRunId] = useState<string | null>(null);

	const [dryRunState, setDryRunState] = useState<{
		job: ScheduledJob;
		result: ScheduleRunResult;
	} | null>(null);

	const [expandedHistoryIds, setExpandedHistoryIds] = useState<ReadonlySet<string>>(
		() => new Set(),
	);
	const [historyByJob, setHistoryByJob] = useState<Record<string, JobRun[]>>({});
	const [historyLoadingIds, setHistoryLoadingIds] = useState<ReadonlySet<string>>(() => new Set());
	const [historyErrors, setHistoryErrors] = useState<Record<string, boolean>>({});

	const activeCount = useMemo(
		() => schedules.filter((j) => j.status === "active").length,
		[schedules],
	);

	const loadHistory = async (jobId: string) => {
		setHistoryLoadingIds((prev) => new Set(prev).add(jobId));
		setHistoryErrors((prev) => ({ ...prev, [jobId]: false }));
		try {
			const detail = await fetchScheduleDetail(jobId);
			setHistoryByJob((prev) => ({ ...prev, [jobId]: detail.runs }));
		} catch {
			setHistoryErrors((prev) => ({ ...prev, [jobId]: true }));
		} finally {
			setHistoryLoadingIds((prev) => {
				const next = new Set(prev);
				next.delete(jobId);
				return next;
			});
		}
	};

	const toggleHistory = (jobId: string) => {
		const isOpen = expandedHistoryIds.has(jobId);
		setExpandedHistoryIds((prev) => {
			const next = new Set(prev);
			if (isOpen) {
				next.delete(jobId);
			} else {
				next.add(jobId);
			}
			return next;
		});
		if (!isOpen && !historyByJob[jobId]) {
			void loadHistory(jobId);
		}
	};

	const handleToggle = async (job: ScheduledJob) => {
		setBusyToggleId(job.id);
		try {
			await onToggleStatus(job);
		} finally {
			setBusyToggleId(null);
		}
	};

	const handleRunNow = async (job: ScheduledJob) => {
		setBusyRunId(job.id);
		try {
			const result = await onRunNow(job);
			if (result && expandedHistoryIds.has(job.id)) {
				void loadHistory(job.id);
			}
		} finally {
			setBusyRunId(null);
		}
	};

	const handleDryRun = async (job: ScheduledJob) => {
		setBusyDryRunId(job.id);
		try {
			const result = await onDryRun(job);
			if (result) {
				setDryRunState({ job, result });
			}
		} finally {
			setBusyDryRunId(null);
		}
	};

	const handleConfirmDelete = async () => {
		if (!deletingJob || deletingBusy) return;
		setDeletingBusy(true);
		try {
			await onDelete(deletingJob);
			setDeletingJob(null);
		} finally {
			setDeletingBusy(false);
		}
	};

	return (
		<div className="mx-auto flex w-full max-w-[1080px] flex-col gap-5 px-4 pt-14 pb-10 sm:px-6 md:pt-8">
			{/* Header */}
			<header className="flex flex-wrap items-start justify-between gap-4">
				<div className="min-w-0">
					<h1
						className="text-[20px] font-medium tracking-[-0.02em]"
						style={{ color: "var(--ink-primary)" }}
					>
						{m.auto_title()}
					</h1>
					<p className="text-[14px]" style={{ color: "var(--ink-secondary)" }}>
						{m.auto_subtitle()}
					</p>
				</div>
				<div className="flex flex-wrap items-center gap-2.5">
					<Badge tone="neutral" mono>
						{m.auto_quota_pill({ active: activeCount, limit: maxActiveSchedules })}
					</Badge>
					<Button
						variant="primary"
						onClick={() => {
							setEditingJob(null);
							setEditorOpen(true);
						}}
					>
						<Plus size={15} weight="regular" aria-hidden="true" />
						{m.auto_new_button()}
					</Button>
				</div>
			</header>

			{/* List / Empty */}
			{schedules.length === 0 ? (
				<EmptyState
					icon={<ClockClockwise size={20} weight="regular" aria-hidden="true" />}
					title={m.auto_empty_title()}
					description={m.auto_empty_body()}
					action={
						<Button
							variant="primary"
							onClick={() => {
								setEditingJob(null);
								setEditorOpen(true);
							}}
						>
							<Plus size={15} weight="regular" aria-hidden="true" />
							{m.auto_new_button()}
						</Button>
					}
				/>
			) : (
				<div className="flex flex-col gap-3">
					{schedules.map((job) => {
						const isActive = job.status === "active";
						const isCompleted = job.status === "completed";
						const isHistoryOpen = expandedHistoryIds.has(job.id);
						const runs = historyByJob[job.id] ?? [];
						const historyLoading = historyLoadingIds.has(job.id);
						const historyError = historyErrors[job.id] === true;
						const humanSchedule = describeScheduleHuman(job.schedule, job.timezone, locale);

						return (
							<article
								key={job.id}
								className="flex min-w-0 flex-col gap-3 rounded-[10px] border p-4"
								style={{
									backgroundColor: "var(--bg-surface)",
									borderColor: "var(--border-hairline)",
									borderLeftWidth: job.status === "auto_paused" ? "3px" : "1px",
									borderLeftColor:
										job.status === "auto_paused"
											? "var(--status-danger)"
											: "var(--border-hairline)",
								}}
							>
								{/* Title & Pills */}
								<div className="flex flex-wrap items-start justify-between gap-2">
									<div className="min-w-0 flex-1">
										<div className="flex flex-wrap items-center gap-2">
											<h2
												className="min-w-0 break-words text-[15px] font-medium tracking-[-0.012em]"
												style={{ color: "var(--ink-primary)" }}
											>
												{job.title}
											</h2>
											<Badge tone={statusTone(job.status)}>{statusLabel(job.status)}</Badge>
											<Badge tone={job.accessMode === "read_write" ? "warn" : "neutral"}>
												{job.accessMode === "read_write"
													? m.auto_access_read_write()
													: m.auto_access_read_only()}
											</Badge>
											<Badge tone="neutral" mono>
												{job.locale === "tr" ? m.locale_tr() : m.locale_en()}
											</Badge>
										</div>
										<p
											className="mt-1 line-clamp-2 break-words text-[13.5px]"
											style={{ color: "var(--ink-secondary)" }}
										>
											{job.prompt}
										</p>
									</div>

									{/* Kill Switch Toggle */}
									{!isCompleted && (
										<Button
											variant={isActive ? "secondary" : "primary"}
											size="sm"
											disabled={busyToggleId === job.id}
											onClick={() => void handleToggle(job)}
										>
											{isActive ? (
												<>
													<Pause size={13} weight="regular" aria-hidden="true" />
													{m.auto_pause_button()}
												</>
											) : (
												<>
													<Play size={13} weight="regular" aria-hidden="true" />
													{m.auto_resume_button()}
												</>
											)}
										</Button>
									)}
								</div>

								{/* Schedule & Timing Meta */}
								<div
									className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]"
									style={{ color: "var(--ink-secondary)" }}
								>
									<span className="inline-flex items-center gap-1.5">
										<ClockClockwise size={13} weight="regular" aria-hidden="true" />
										{humanSchedule}
									</span>
									<span className="font-mono tabular-nums" style={{ color: "var(--ink-muted)" }}>
										{m.auto_next_run_label()}:{" "}
										{job.nextRunAt
											? formatZonedTime(job.nextRunAt, job.timezone, bcp47)
											: m.auto_no_upcoming_run()}
									</span>
									{job.lastRunAt && (
										<span className="font-mono tabular-nums" style={{ color: "var(--ink-muted)" }}>
											{m.auto_last_run_label({
												time: formatZonedTime(job.lastRunAt, job.timezone, bcp47),
											})}
										</span>
									)}
									<span className="font-mono tabular-nums" style={{ color: "var(--ink-muted)" }}>
										{m.auto_run_count({ count: job.runCount })}
									</span>
								</div>

								{job.lastErrorCode && (
									<div
										className="flex items-center gap-1.5 text-[12px]"
										style={{ color: "var(--status-danger)" }}
									>
										<WarningCircle size={13} weight="regular" aria-hidden="true" />
										<span className="font-mono">
											{m.auto_last_error({ code: job.lastErrorCode })}
										</span>
									</div>
								)}

								{/* Controls Bar */}
								<div
									className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5"
									style={{ borderColor: "var(--border-hairline)" }}
								>
									<div className="flex flex-wrap items-center gap-1.5">
										<Button
											variant="secondary"
											size="sm"
											disabled={busyRunId === job.id || busyDryRunId === job.id}
											onClick={() => void handleRunNow(job)}
										>
											<Play size={13} weight="regular" aria-hidden="true" />
											{busyRunId === job.id ? m.auto_running() : m.auto_run_now()}
										</Button>
										<Button
											variant="secondary"
											size="sm"
											disabled={busyDryRunId === job.id || busyRunId === job.id}
											onClick={() => void handleDryRun(job)}
										>
											<Flask size={13} weight="regular" aria-hidden="true" />
											{busyDryRunId === job.id ? m.auto_running() : m.auto_dry_run()}
										</Button>
										<Button variant="ghost" size="sm" onClick={() => toggleHistory(job.id)}>
											{isHistoryOpen ? (
												<CaretUp size={13} weight="regular" aria-hidden="true" />
											) : (
												<CaretDown size={13} weight="regular" aria-hidden="true" />
											)}
											{m.auto_history_toggle()}
										</Button>
									</div>

									<div className="flex items-center gap-1">
										<Button
											variant="ghost"
											size="sm"
											onClick={() => {
												setEditingJob(job);
												setEditorOpen(true);
											}}
										>
											<PencilSimple size={13} weight="regular" aria-hidden="true" />
											{m.common_edit()}
										</Button>
										<Button
											variant="ghost"
											size="sm"
											aria-label={`${m.common_delete()} ${job.title}`}
											onClick={() => setDeletingJob(job)}
										>
											<Trash size={13} weight="regular" aria-hidden="true" />
											{m.common_delete()}
										</Button>
									</div>
								</div>

								{/* Expandable Run History */}
								{isHistoryOpen && (
									<div
										className="flex flex-col gap-2 rounded-[8px] border p-3"
										style={{
											backgroundColor: "var(--bg-canvas)",
											borderColor: "var(--border-hairline)",
										}}
									>
										{historyLoading ? (
											<p className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
												{m.auto_history_loading()}
											</p>
										) : historyError ? (
											<p className="text-[12px]" style={{ color: "var(--status-danger)" }}>
												{m.auto_history_error()}
											</p>
										) : runs.length === 0 ? (
											<p className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
												{m.auto_history_empty()}
											</p>
										) : (
											<div className="flex flex-col gap-2">
												{runs.map((run) => (
													<div
														key={run.id}
														className="flex min-w-0 flex-col gap-1 rounded-[6px] border p-2.5"
														style={{
															backgroundColor: "var(--bg-surface)",
															borderColor: "var(--border-hairline)",
														}}
													>
														<div className="flex flex-wrap items-center justify-between gap-2">
															<div className="flex flex-wrap items-center gap-1.5">
																<Badge tone={runStatusTone(run.status)}>
																	{runStatusLabel(run.status)}
																</Badge>
																<Badge tone="neutral">{triggerLabel(run.triggerType)}</Badge>
																{run.actions.length > 0 && (
																	<Badge tone="neutral" mono>
																		{m.auto_history_actions_count({ count: run.actions.length })}
																	</Badge>
																)}
															</div>
															<span
																className="font-mono text-[12px] tabular-nums"
																style={{ color: "var(--ink-muted)" }}
															>
																{formatZonedTime(run.startedAt, job.timezone, bcp47)}
															</span>
														</div>
														{run.skipReason && (
															<p className="text-[12px]" style={{ color: "var(--ink-secondary)" }}>
																{m.auto_history_skip_reason({ reason: run.skipReason })}
															</p>
														)}
														{run.errorCode && (
															<p
																className="font-mono text-[12px]"
																style={{ color: "var(--status-danger)" }}
															>
																{m.auto_history_error_code({ code: run.errorCode })}
																{run.errorMessage ? ` · ${run.errorMessage}` : ""}
															</p>
														)}
														{run.summaryMarkdown && (
															<p
																className="line-clamp-3 break-words text-[13px]"
																style={{ color: "var(--ink-primary)" }}
															>
																{run.summaryMarkdown}
															</p>
														)}
													</div>
												))}
											</div>
										)}
									</div>
								)}
							</article>
						);
					})}
				</div>
			)}

			{/* Editor Dialog */}
			<AutomationEditorDialog
				open={editorOpen}
				job={editingJob}
				minIntervalMinutes={minIntervalMinutes}
				onClose={() => setEditorOpen(false)}
				onCreate={onCreate}
				onUpdate={onUpdate}
			/>

			{/* Dry Run Preview Dialog */}
			<Dialog
				open={dryRunState !== null}
				onClose={() => setDryRunState(null)}
				title={m.auto_dry_run_title()}
				closeLabel={m.common_close()}
				maxWidth="620px"
			>
				{dryRunState && (
					<div className="flex max-h-[75vh] flex-col gap-3 overflow-y-auto">
						<div className="flex flex-wrap items-center gap-2">
							<Badge tone="accent">{m.auto_dry_run_badge()}</Badge>
							<span
								className="min-w-0 truncate text-[14px] font-medium"
								style={{ color: "var(--ink-primary)" }}
							>
								{dryRunState.job.title}
							</span>
						</div>
						<div
							className="rounded-[8px] border px-3 py-2 text-[12px]"
							style={{
								backgroundColor: "var(--bg-canvas)",
								borderColor: "var(--border-hairline)",
								color: "var(--ink-secondary)",
							}}
						>
							{m.auto_dry_run_notice()}
						</div>
						{dryRunState.result.status === "failed" ? (
							<div
								className="rounded-[8px] border p-3 text-[13px]"
								style={{
									backgroundColor: "var(--status-danger-soft)",
									borderColor: "var(--border-hairline)",
									color: "var(--status-danger)",
								}}
							>
								{m.auto_dry_run_failed()}
								{dryRunState.result.errorCode ? ` (${dryRunState.result.errorCode})` : ""}
							</div>
						) : dryRunState.result.skipped ? (
							<div
								className="rounded-[8px] border p-3 text-[13px]"
								style={{
									backgroundColor: "var(--bg-canvas)",
									borderColor: "var(--border-hairline)",
									color: "var(--ink-secondary)",
								}}
							>
								{m.auto_dry_run_skipped()}
								{dryRunState.result.skipReason ? ` — ${dryRunState.result.skipReason}` : ""}
							</div>
						) : dryRunState.result.summaryMarkdown ? (
							<div
								className="rounded-[8px] border p-3"
								style={{
									backgroundColor: "var(--bg-canvas)",
									borderColor: "var(--border-hairline)",
								}}
							>
								<ChatMarkdown content={dryRunState.result.summaryMarkdown} />
							</div>
						) : (
							<p className="text-[13px]" style={{ color: "var(--ink-muted)" }}>
								{m.auto_dry_run_no_summary()}
							</p>
						)}
						<div className="flex justify-end pt-1">
							<Button variant="secondary" size="sm" onClick={() => setDryRunState(null)}>
								{m.common_close()}
							</Button>
						</div>
					</div>
				)}
			</Dialog>

			{/* Delete AlertDialog */}
			<AlertDialog
				open={deletingJob !== null}
				onClose={() => {
					if (!deletingBusy) setDeletingJob(null);
				}}
				title={m.auto_delete_title()}
				closeLabel={m.common_close()}
				tone="danger"
			>
				{deletingJob && (
					<div className="flex flex-col gap-4">
						<p className="text-[13.5px] leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
							{m.auto_delete_body({ title: deletingJob.title })}
						</p>
						<div className="flex items-center justify-end gap-2">
							<Button
								variant="secondary"
								size="sm"
								disabled={deletingBusy}
								onClick={() => setDeletingJob(null)}
							>
								{m.common_cancel()}
							</Button>
							<Button
								variant="danger"
								size="sm"
								disabled={deletingBusy}
								onClick={() => void handleConfirmDelete()}
							>
								<Trash size={14} weight="regular" aria-hidden="true" />
								{m.auto_delete_confirm()}
							</Button>
						</div>
					</div>
				)}
			</AlertDialog>
		</div>
	);
}
