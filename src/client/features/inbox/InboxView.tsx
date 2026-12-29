import {
	Archive,
	ArrowCounterClockwise,
	ChatTeardropText,
	Check,
	CheckCircle,
	ClockClockwise,
	EnvelopeOpen,
	Pause,
	Play,
	Tray,
	Warning,
	WarningCircle,
} from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { getBcp47 } from "../../../shared/i18n/format";
import type {
	ExecutedActionReceipt,
	InboxItem,
	InboxItemKind,
	InboxItemStatus,
	ScheduledJob,
} from "../../../shared/types";
import { Badge, type BadgeTone, Button, EmptyState, type TabItem, Tabs } from "../../components/ui";
import * as m from "../../paraglide/messages.js";
import { useLocale } from "../../providers/LocaleProvider";
import { useShell } from "../../providers/ShellProvider";
import { ChatMarkdown } from "../chat/ChatMarkdown";

type InboxFilter = "all" | "unread" | "alerts";

export interface InboxViewProps {
	items: readonly InboxItem[];
	schedules: readonly ScheduledJob[];
	onUpdateStatus: (id: string, status: InboxItemStatus) => Promise<void>;
	onMarkAllRead: () => Promise<void>;
	onToggleScheduleStatus: (job: ScheduledJob) => Promise<void>;
	onUndoAudit: (auditId: string, scope: "workspace" | "kb") => Promise<boolean>;
}

function kindLabel(kind: InboxItemKind): string {
	switch (kind) {
		case "briefing":
			return m.inbox_kind_briefing();
		case "action_receipt":
			return m.inbox_kind_action_receipt();
		case "alert":
			return m.inbox_kind_alert();
	}
}

function kindTone(kind: InboxItemKind): BadgeTone {
	switch (kind) {
		case "briefing":
			return "accent";
		case "action_receipt":
			return "safe";
		case "alert":
			return "danger";
	}
}

function alertMetaMessage(metaCode: string | null): string | null {
	switch (metaCode) {
		case "inbox_alert_auto_paused":
			return m.inbox_alert_auto_paused();
		case "inbox_alert_partial_failure":
			return m.inbox_alert_partial_failure();
		case "inbox_alert_quota_exceeded":
			return m.inbox_alert_quota_exceeded();
		case "inbox_alert_missed_once":
			return m.inbox_alert_missed_once();
		default:
			return null;
	}
}

function formatActionSummary(action: ExecutedActionReceipt): string {
	const title =
		typeof action.summaryParams.title === "string"
			? action.summaryParams.title
			: (action.entityKey ?? action.toolName);
	const keyPrefix =
		typeof action.summaryParams.key === "string" && action.summaryParams.key.length > 0
			? `${action.summaryParams.key} · `
			: "";
	const name =
		typeof action.summaryParams.name === "string" ? action.summaryParams.name : action.toolName;

	switch (action.summaryCode) {
		case "action_task_created":
			return m.inbox_action_task_created({ title: `${keyPrefix}${title}` });
		case "action_task_updated":
			return m.inbox_action_task_updated({ title: `${keyPrefix}${title}` });
		case "action_task_reassigned":
			return m.inbox_action_task_reassigned({ title: `${keyPrefix}${title}` });
		case "action_member_created":
			return m.inbox_action_member_created({ name });
		case "action_member_updated":
			return m.inbox_action_member_updated({ name });
		case "action_memory_saved":
			return m.inbox_action_memory_saved();
		case "action_memory_superseded":
			return m.inbox_action_memory_superseded();
		case "action_memory_conflict":
			return m.inbox_action_memory_conflict();
		default:
			return m.inbox_action_generic({ tool: action.toolName });
	}
}

function formatSnippet(markdown: string, maxLen = 180): string {
	const compact = markdown
		.replace(/[#*_`>~[\]()]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	if (compact.length <= maxLen) return compact;
	return `${compact.slice(0, maxLen).trimEnd()}…`;
}

export function InboxView({
	items,
	schedules,
	onUpdateStatus,
	onMarkAllRead,
	onToggleScheduleStatus,
	onUndoAudit,
}: InboxViewProps) {
	const { locale } = useLocale();
	const { openChatWithContext } = useShell();
	const [filter, setFilter] = useState<InboxFilter>("all");
	const [busyItemId, setBusyItemId] = useState<string | null>(null);
	const [busyJobId, setBusyJobId] = useState<string | null>(null);
	const [busyUndoIds, setBusyUndoIds] = useState<ReadonlySet<string>>(() => new Set());
	const [undoneAuditIds, setUndoneAuditIds] = useState<ReadonlySet<string>>(() => new Set());
	const [markingAll, setMarkingAll] = useState(false);

	const schedulesById = useMemo(() => new Map(schedules.map((s) => [s.id, s])), [schedules]);

	const activeItems = useMemo(() => items.filter((item) => item.status !== "archived"), [items]);
	const unreadCount = useMemo(
		() => activeItems.filter((item) => item.status === "unread").length,
		[activeItems],
	);
	const alertCount = useMemo(
		() => activeItems.filter((item) => item.kind === "alert").length,
		[activeItems],
	);
	const unreadAlertCount = useMemo(
		() => activeItems.filter((item) => item.kind === "alert" && item.status === "unread").length,
		[activeItems],
	);

	const filteredItems = useMemo(() => {
		if (filter === "unread") return activeItems.filter((item) => item.status === "unread");
		if (filter === "alerts") return activeItems.filter((item) => item.kind === "alert");
		return activeItems;
	}, [activeItems, filter]);

	const timestampFormatter = useMemo(
		() =>
			new Intl.DateTimeFormat(getBcp47(locale), {
				dateStyle: "medium",
				timeStyle: "short",
			}),
		[locale],
	);

	const tabs: TabItem<InboxFilter>[] = [
		{ id: "all", label: m.inbox_tab_all(), count: activeItems.length },
		{ id: "unread", label: m.inbox_tab_unread(), count: unreadCount },
		{ id: "alerts", label: m.inbox_tab_alerts(), count: alertCount },
	];

	const handleStatusChange = async (id: string, nextStatus: InboxItemStatus) => {
		setBusyItemId(id);
		try {
			await onUpdateStatus(id, nextStatus);
		} finally {
			setBusyItemId(null);
		}
	};

	const handleMarkAll = async () => {
		if (unreadCount === 0 || markingAll) return;
		setMarkingAll(true);
		try {
			await onMarkAllRead();
		} finally {
			setMarkingAll(false);
		}
	};

	const handleToggleJob = async (job: ScheduledJob) => {
		setBusyJobId(job.id);
		try {
			await onToggleScheduleStatus(job);
		} finally {
			setBusyJobId(null);
		}
	};

	const handleUndoAction = async (auditId: string, scope: "workspace" | "kb") => {
		if (busyUndoIds.has(auditId) || undoneAuditIds.has(auditId)) return;
		setBusyUndoIds((prev) => new Set(prev).add(auditId));
		try {
			const ok = await onUndoAudit(auditId, scope);
			if (ok) {
				setUndoneAuditIds((prev) => new Set(prev).add(auditId));
			}
		} finally {
			setBusyUndoIds((prev) => {
				const next = new Set(prev);
				next.delete(auditId);
				return next;
			});
		}
	};

	return (
		<div className="mx-auto flex w-full max-w-[960px] flex-col gap-5 px-4 pt-14 pb-10 sm:px-6 md:pt-8">
			{/* Header */}
			<header className="flex flex-wrap items-start justify-between gap-4">
				<div className="min-w-0">
					<h1
						className="text-[20px] font-medium tracking-[-0.02em]"
						style={{ color: "var(--ink-primary)" }}
					>
						{m.inbox_title()}
					</h1>
					<p className="text-[14px]" style={{ color: "var(--ink-secondary)" }}>
						{m.inbox_subtitle()}
					</p>
				</div>
				<div className="flex flex-wrap items-center gap-2.5">
					<span
						aria-live="polite"
						className="font-mono text-[12px] tabular-nums"
						style={{ color: "var(--ink-muted)" }}
					>
						{unreadCount > 0
							? m.inbox_summary_counts({ unread: unreadCount, alerts: unreadAlertCount })
							: m.inbox_summary_all_read()}
					</span>
					<Button
						variant="secondary"
						size="sm"
						disabled={unreadCount === 0 || markingAll}
						onClick={() => void handleMarkAll()}
					>
						<CheckCircle size={14} weight="regular" aria-hidden="true" />
						{m.inbox_mark_all_read()}
					</Button>
				</div>
			</header>

			{/* Filter Tabs */}
			<div>
				<Tabs items={tabs} value={filter} onChange={setFilter} ariaLabel={m.inbox_title()} />
			</div>

			{/* List / Empty */}
			{filteredItems.length === 0 ? (
				<EmptyState
					icon={<Tray size={20} weight="regular" aria-hidden="true" />}
					title={
						filter === "unread"
							? m.inbox_empty_unread_title()
							: filter === "alerts"
								? m.inbox_empty_alerts_title()
								: m.inbox_empty_all_title()
					}
					description={
						filter === "unread"
							? m.inbox_empty_unread_body()
							: filter === "alerts"
								? m.inbox_empty_alerts_body()
								: m.inbox_empty_all_body()
					}
				/>
			) : (
				<div className="flex flex-col gap-3">
					{filteredItems.map((item) => {
						const isUnread = item.status === "unread";
						const sourceJob = item.jobId ? schedulesById.get(item.jobId) : undefined;
						const metaMessage = alertMetaMessage(item.metaCode);
						const railColor =
							item.severity === "danger"
								? "var(--status-danger)"
								: item.severity === "warn"
									? "var(--status-warn)"
									: isUnread
										? "var(--accent-primary)"
										: undefined;
						const isItemBusy = busyItemId === item.id;
						const canToggleSource = sourceJob && sourceJob.status !== "completed";
						const sourceActive = sourceJob?.status === "active";

						return (
							<article
								key={item.id}
								className="flex min-w-0 flex-col gap-3 rounded-[10px] border p-4"
								style={{
									backgroundColor: "var(--bg-surface)",
									borderColor: "var(--border-hairline)",
									borderLeftWidth: railColor ? "3px" : "1px",
									borderLeftColor: railColor ?? "var(--border-hairline)",
								}}
							>
								{/* Card Top Meta Row */}
								<div className="flex flex-wrap items-start justify-between gap-2">
									<div className="flex min-w-0 flex-wrap items-center gap-2">
										{isUnread && (
											<>
												<span
													aria-hidden="true"
													title={m.inbox_status_unread()}
													className="h-2 w-2 shrink-0 rounded-full"
													style={{ backgroundColor: "var(--accent-primary)" }}
												/>
												<span className="sr-only">{m.inbox_status_unread()}</span>
											</>
										)}
										<Badge tone={kindTone(item.kind)}>
											{item.kind === "alert" && (
												<Warning size={12} weight="regular" aria-hidden="true" />
											)}
											{kindLabel(item.kind)}
										</Badge>
										<h2
											className="min-w-0 break-words text-[15px] font-medium tracking-[-0.012em]"
											style={{ color: "var(--ink-primary)" }}
										>
											{item.title}
										</h2>
									</div>
									<time
										dateTime={item.createdAt}
										className="shrink-0 font-mono text-[12px] tabular-nums"
										style={{ color: "var(--ink-muted)" }}
									>
										{timestampFormatter.format(new Date(item.createdAt))}
									</time>
								</div>

								{/* Alert MetaCode Banner */}
								{metaMessage && (
									<div
										className="flex items-start gap-2 rounded-[8px] border px-3 py-2 text-[13px]"
										style={{
											backgroundColor:
												item.severity === "danger"
													? "var(--status-danger-soft)"
													: "var(--status-warn-soft)",
											borderColor: "var(--border-hairline)",
											color: "var(--ink-primary)",
										}}
									>
										<WarningCircle
											size={15}
											weight="regular"
											aria-hidden="true"
											style={{
												color:
													item.severity === "danger"
														? "var(--status-danger)"
														: "var(--status-warn)",
												flexShrink: 0,
												marginTop: 2,
											}}
										/>
										<span className="min-w-0 break-words">{metaMessage}</span>
									</div>
								)}

								{/* Source Automation Chip + 1-Click Pause/Resume */}
								{sourceJob && (
									<div className="flex flex-wrap items-center gap-2">
										<span
											className="inline-flex min-w-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[12px]"
											style={{
												backgroundColor: "var(--bg-canvas)",
												borderColor: "var(--border-hairline)",
												color: "var(--ink-secondary)",
											}}
										>
											<ClockClockwise size={13} weight="regular" aria-hidden="true" />
											<span className="truncate">
												{m.inbox_source_automation({ title: sourceJob.title })}
											</span>
										</span>
										{canToggleSource && (
											<Button
												variant="ghost"
												size="sm"
												disabled={busyJobId === sourceJob.id}
												onClick={() => void handleToggleJob(sourceJob)}
											>
												{sourceActive ? (
													<>
														<Pause size={13} weight="regular" aria-hidden="true" />
														{m.inbox_source_pause()}
													</>
												) : (
													<>
														<Play size={13} weight="regular" aria-hidden="true" />
														{m.inbox_source_resume()}
													</>
												)}
											</Button>
										)}
									</div>
								)}

								{/* Markdown Body */}
								<div className="min-w-0">
									<ChatMarkdown content={item.bodyMarkdown} />
								</div>

								{/* Executed Action Receipts with [Undo] */}
								{item.actions.length > 0 && (
									<div
										className="flex flex-col gap-1.5 rounded-[8px] border p-2.5"
										style={{
											backgroundColor: "var(--bg-canvas)",
											borderColor: "var(--border-hairline)",
										}}
									>
										<div className="text-[12px] font-medium" style={{ color: "var(--ink-muted)" }}>
											{m.inbox_actions_heading()}
										</div>
										<ul className="m-0 flex list-none flex-col gap-1.5 p-0">
											{item.actions.map((action, idx) => {
												const auditId = action.auditId;
												const isUndone = auditId ? undoneAuditIds.has(auditId) : false;
												const isUndoing = auditId ? busyUndoIds.has(auditId) : false;
												return (
													<li
														key={auditId ?? `${action.toolName}-${idx}`}
														className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-[13px]"
													>
														<span className="flex min-w-0 items-center gap-2">
															<span
																aria-hidden="true"
																className="h-1.5 w-1.5 shrink-0 rounded-full"
																style={{
																	backgroundColor: isUndone
																		? "var(--ink-muted)"
																		: "var(--status-safe)",
																}}
															/>
															<span
																className="min-w-0 break-words"
																style={{
																	color: isUndone ? "var(--ink-muted)" : "var(--ink-primary)",
																}}
															>
																{formatActionSummary(action)}
															</span>
														</span>
														{auditId &&
															(isUndone ? (
																<Badge tone="neutral">{m.inbox_action_undone()}</Badge>
															) : (
																<Button
																	variant="secondary"
																	size="sm"
																	disabled={isUndoing}
																	onClick={() =>
																		void handleUndoAction(auditId, action.auditScope ?? "workspace")
																	}
																>
																	<ArrowCounterClockwise
																		size={13}
																		weight="regular"
																		aria-hidden="true"
																	/>
																	{m.common_undo()}
																</Button>
															))}
													</li>
												);
											})}
										</ul>
									</div>
								)}

								{/* Action Bar */}
								<div
									className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5"
									style={{ borderColor: "var(--border-hairline)" }}
								>
									<div className="flex flex-wrap items-center gap-1.5">
										<Button
											variant="ghost"
											size="sm"
											disabled={isItemBusy}
											onClick={() => void handleStatusChange(item.id, isUnread ? "read" : "unread")}
										>
											{isUnread ? (
												<>
													<Check size={13} weight="regular" aria-hidden="true" />
													{m.inbox_mark_read()}
												</>
											) : (
												<>
													<EnvelopeOpen size={13} weight="regular" aria-hidden="true" />
													{m.inbox_mark_unread()}
												</>
											)}
										</Button>
										<Button
											variant="ghost"
											size="sm"
											disabled={isItemBusy}
											onClick={() => void handleStatusChange(item.id, "archived")}
										>
											<Archive size={13} weight="regular" aria-hidden="true" />
											{m.inbox_archive()}
										</Button>
									</div>
									<Button
										variant="secondary"
										size="sm"
										onClick={() =>
											openChatWithContext(
												m.inbox_continue_prompt({
													title: item.title,
													snippet: formatSnippet(item.bodyMarkdown),
												}),
											)
										}
									>
										<ChatTeardropText size={13} weight="regular" aria-hidden="true" />
										{m.inbox_continue_in_chat()}
									</Button>
								</div>
							</article>
						);
					})}
				</div>
			)}
		</div>
	);
}
