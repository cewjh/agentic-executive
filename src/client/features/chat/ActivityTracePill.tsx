import {
	CaretDown,
	CaretRight,
	CheckCircle,
	CircleNotch,
	WarningCircle,
	XCircle,
} from "@phosphor-icons/react";
import { useState } from "react";
import * as m from "../../paraglide/messages.js";

export type TraceItemState =
	"loading" | "streaming" | "waiting-approval" | "approved" | "complete" | "error" | "denied";

export interface TraceItem {
	id: string;
	toolName: string;
	state: TraceItemState;
	reasoningText?: string;
}

export function traceLabelForTool(toolName: string): string {
	switch (toolName) {
		case "__reasoning__":
			return m.chat_thinking_label();
		case "workspace_search":
			return m.chat_trace_workspace_search();
		case "workspace_get_member_workload":
			return m.chat_trace_workspace_workload();
		case "workspace_upsert_task":
			return m.chat_trace_workspace_upsert();
		case "workspace_manage_member":
			return m.chat_trace_workspace_member();
		case "workspace_bulk_reassign":
			return m.chat_trace_workspace_bulk();
		case "workspace_bulk_update_tasks":
			return m.chat_trace_workspace_bulk_update();
		case "workspace_bulk_create_tasks":
			return m.chat_trace_workspace_bulk_create();
		case "workspace_bulk_create_members":
			return m.chat_trace_workspace_bulk_create_members();
		case "workspace_bulk_remove_members":
			return m.chat_trace_workspace_bulk_remove_members();
		case "workspace_delete_preview":
			return m.chat_trace_workspace_preview();
		case "kb_search":
			return m.chat_trace_kb_search();
		case "kb_save_memory":
			return m.chat_trace_kb_save();
		case "kb_delete_item":
			return m.chat_trace_kb_delete();
		case "kb_ingest_attachment":
			return m.chat_trace_kb_ingest();
		case "web_search":
			return m.chat_trace_web_search();
		case "render_ui":
			return m.chat_trace_render_ui();
		case "schedule_list":
			return m.chat_trace_schedule_list();
		case "schedule_create":
			return m.chat_trace_schedule_create();
		case "schedule_manage":
			return m.chat_trace_schedule_manage();
		default:
			return m.chat_trace_generic({ tool: toolName });
	}
}

function stateBadgeText(state: TraceItemState): string {
	switch (state) {
		case "waiting-approval":
			return m.chat_trace_state_waiting();
		case "approved":
			return m.chat_trace_state_approved();
		case "complete":
			return m.chat_trace_state_done();
		case "error":
			return m.chat_trace_state_error();
		case "denied":
			return m.chat_trace_state_denied();
		default:
			return m.chat_steps_running();
	}
}

export interface ActivityTracePillProps {
	items: readonly TraceItem[];
	isLive: boolean;
}

export function ActivityTracePill({ items, isLive }: ActivityTracePillProps) {
	const [expanded, setExpanded] = useState(false);
	if (items.length === 0) return null;

	const hasActive =
		isLive ||
		items.some(
			(it) => it.state === "loading" || it.state === "streaming" || it.state === "approved",
		);
	const hasError = items.some((it) => it.state === "error");
	const hasWaiting = items.some((it) => it.state === "waiting-approval");
	const toolCount = items.filter((it) => it.toolName !== "__reasoning__").length;
	const displayCount = toolCount > 0 ? toolCount : items.length;
	const activeItem =
		items.find(
			(it) => it.state === "loading" || it.state === "streaming" || it.state === "waiting-approval",
		) ?? items[items.length - 1];
	if (!activeItem) return null;

	const summaryText = hasActive
		? traceLabelForTool(activeItem.toolName)
		: hasWaiting
			? m.chat_trace_state_waiting()
			: hasError
				? m.chat_trace_state_error()
				: m.chat_steps_done({ count: displayCount });

	return (
		<div className="flex flex-col gap-1.5" aria-live="polite">
			<button
				type="button"
				aria-expanded={expanded}
				onClick={() => setExpanded((prev) => !prev)}
				className="inline-flex w-fit max-w-full cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] font-medium transition-[background-color,border-color] duration-150 hover:bg-[var(--bg-surface-hover)]"
				style={{
					backgroundColor: "var(--bg-surface)",
					borderColor: "var(--border-hairline)",
					color: hasError
						? "var(--status-danger)"
						: hasWaiting
							? "var(--status-warn)"
							: "var(--ink-secondary)",
				}}
			>
				{hasActive ? (
					<CircleNotch
						size={13}
						weight="regular"
						aria-hidden="true"
						className="animate-spin"
						style={{ color: "var(--accent-primary)", flexShrink: 0 }}
					/>
				) : hasError ? (
					<WarningCircle
						size={13}
						weight="regular"
						aria-hidden="true"
						style={{ color: "var(--status-danger)", flexShrink: 0 }}
					/>
				) : hasWaiting ? (
					<WarningCircle
						size={13}
						weight="regular"
						aria-hidden="true"
						style={{ color: "var(--status-warn)", flexShrink: 0 }}
					/>
				) : (
					<CheckCircle
						size={13}
						weight="regular"
						aria-hidden="true"
						style={{ color: "var(--status-safe)", flexShrink: 0 }}
					/>
				)}
				<span className="truncate">{summaryText}</span>
				{expanded ? (
					<CaretDown size={12} weight="regular" aria-hidden="true" />
				) : (
					<CaretRight size={12} weight="regular" aria-hidden="true" />
				)}
			</button>

			{expanded && (
				<ul
					className="flex flex-col gap-1.5 rounded-[8px] border p-2.5 text-[12px]"
					style={{
						backgroundColor: "var(--bg-canvas)",
						borderColor: "var(--border-hairline)",
						color: "var(--ink-secondary)",
					}}
				>
					{items.map((item) => (
						<li key={item.id} className="flex flex-col gap-1">
							<div className="flex items-center justify-between gap-2">
								<span className="flex min-w-0 items-center gap-1.5">
									{item.state === "complete" ? (
										<CheckCircle
											size={13}
											weight="regular"
											aria-hidden="true"
											style={{ color: "var(--status-safe)", flexShrink: 0 }}
										/>
									) : item.state === "error" ? (
										<WarningCircle
											size={13}
											weight="regular"
											aria-hidden="true"
											style={{ color: "var(--status-danger)", flexShrink: 0 }}
										/>
									) : item.state === "denied" ? (
										<XCircle
											size={13}
											weight="regular"
											aria-hidden="true"
											style={{ color: "var(--ink-muted)", flexShrink: 0 }}
										/>
									) : item.state === "waiting-approval" ? (
										<WarningCircle
											size={13}
											weight="regular"
											aria-hidden="true"
											style={{ color: "var(--status-warn)", flexShrink: 0 }}
										/>
									) : (
										<CircleNotch
											size={13}
											weight="regular"
											aria-hidden="true"
											className="animate-spin"
											style={{ color: "var(--accent-primary)", flexShrink: 0 }}
										/>
									)}
									<span className="truncate">{traceLabelForTool(item.toolName)}</span>
								</span>
								<span
									className="shrink-0 font-mono text-[12px]"
									style={{ color: "var(--ink-muted)" }}
								>
									{stateBadgeText(item.state)}
								</span>
							</div>
							{item.reasoningText && (
								<p
									className="whitespace-pre-wrap break-words rounded-[6px] px-2 py-1 text-[12px]"
									style={{
										backgroundColor: "var(--bg-surface)",
										color: "var(--ink-muted)",
									}}
								>
									{item.reasoningText}
								</p>
							)}
						</li>
					))}
				</ul>
			)}
		</div>
	);
}
