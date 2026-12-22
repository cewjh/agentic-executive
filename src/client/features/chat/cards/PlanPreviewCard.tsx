import { CheckCircle, Warning, XCircle } from "@phosphor-icons/react";
import { useState } from "react";
import type { HitlApprovalPayload, TaskWithDerived, User } from "../../../../shared/types";
import { Badge, Button } from "../../../components/ui";
import * as m from "../../../paraglide/messages.js";

export interface PlanPreviewCardProps {
	toolName: string;
	payload: HitlApprovalPayload | null;
	rawInput: Record<string, unknown>;
	tasks: readonly TaskWithDerived[];
	users: readonly User[];
	approvalState: "waiting" | "approved" | "denied" | "done" | "error";
	onRespond: (approved: boolean) => void;
}

function formatStatusLabel(status: string): string {
	switch (status) {
		case "backlog":
			return m.status_backlog();
		case "todo":
			return m.status_todo();
		case "in_progress":
			return m.status_in_progress();
		case "in_review":
			return m.status_in_review();
		case "done":
			return m.status_done();
		case "cancelled":
			return m.status_cancelled();
		default:
			return status;
	}
}

function formatPriorityLabel(priority: string): string {
	switch (priority) {
		case "p0":
			return m.priority_p0();
		case "p1":
			return m.priority_p1();
		case "p2":
			return m.priority_p2();
		case "p3":
			return m.priority_p3();
		default:
			return priority;
	}
}

export function PlanPreviewCard({
	toolName,
	payload,
	rawInput,
	tasks,
	users,
	approvalState,
	onRespond,
}: PlanPreviewCardProps) {
	const [submitting, setSubmitting] = useState(false);

	const taskIds = Array.isArray(rawInput.taskIds)
		? rawInput.taskIds.filter((x): x is string => typeof x === "string")
		: [];
	const isBulkReassign = toolName === "workspace_bulk_reassign";
	const isBulkUpdate = toolName === "workspace_bulk_update_tasks";
	const isBulkCreate = toolName === "workspace_bulk_create_tasks";
	const isBulkCreateMembers = toolName === "workspace_bulk_create_members";
	const isBulk = isBulkReassign || isBulkUpdate;

	const rawHeterogeneousUpdates =
		isBulkUpdate && Array.isArray(rawInput.updates) ? rawInput.updates : [];
	const updateTaskCounts = new Map<string, number>();
	const updateEntries = rawHeterogeneousUpdates
		.filter(
			(item): item is Record<string, unknown> =>
				Boolean(item) && typeof item === "object" && typeof item.taskId === "string",
		)
		.map((item) => {
			const taskId = item.taskId as string;
			const occurrence = (updateTaskCounts.get(taskId) ?? 0) + 1;
			updateTaskCounts.set(taskId, occurrence);
			return {
				rowKey: `${taskId}#${occurrence}`,
				taskId,
				status: typeof item.status === "string" ? item.status : undefined,
				priority: typeof item.priority === "string" ? item.priority : undefined,
				hasAssignee: "assigneeId" in item && item.assigneeId !== undefined,
				assigneeId: typeof item.assigneeId === "string" ? item.assigneeId : null,
			};
		});
	const isHeterogeneousUpdate = isBulkUpdate && updateEntries.length > 0;

	const rawCreateMembers =
		isBulkCreateMembers && Array.isArray(rawInput.members) ? rawInput.members : [];
	const emailCounts = new Map<string, number>();
	const memberItems = rawCreateMembers
		.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
		.map((item) => {
			const name = typeof item.name === "string" ? item.name : "—";
			const email = typeof item.email === "string" ? item.email : "";
			const keyBase = email || name;
			const occurrence = (emailCounts.get(keyBase) ?? 0) + 1;
			emailCounts.set(keyBase, occurrence);
			return {
				rowKey: `${keyBase}#${occurrence}`,
				name,
				email,
				role: typeof item.role === "string" ? item.role : "",
				department: typeof item.department === "string" ? item.department : "",
				weeklyCapacityHours:
					typeof item.weeklyCapacityHours === "number" ? item.weeklyCapacityHours : 40,
			};
		});

	const rawCreateTasks = isBulkCreate && Array.isArray(rawInput.tasks) ? rawInput.tasks : [];
	const titleCounts = new Map<string, number>();
	const createItems = rawCreateTasks
		.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
		.map((item) => {
			const title = typeof item.title === "string" ? item.title : "—";
			const occurrence = (titleCounts.get(title) ?? 0) + 1;
			titleCounts.set(title, occurrence);
			return {
				rowKey: `${title}#${occurrence}`,
				title,
				priority: typeof item.priority === "string" ? item.priority : undefined,
				status: typeof item.status === "string" ? item.status : undefined,
				assigneeId: typeof item.assigneeId === "string" ? item.assigneeId : null,
				hasAssignee: "assigneeId" in item && item.assigneeId !== undefined,
				estimatedHours: typeof item.estimatedHours === "number" ? item.estimatedHours : undefined,
			};
		});

	const toAssigneeId = typeof rawInput.toAssigneeId === "string" ? rawInput.toAssigneeId : null;
	const hasAssigneeUpdate =
		isBulkUpdate && "assigneeId" in rawInput && rawInput.assigneeId !== undefined;
	const updateAssigneeId =
		hasAssigneeUpdate && typeof rawInput.assigneeId === "string" ? rawInput.assigneeId : null;
	const updateStatus =
		isBulkUpdate && typeof rawInput.status === "string" ? rawInput.status : undefined;
	const updatePriority =
		isBulkUpdate && typeof rawInput.priority === "string" ? rawInput.priority : undefined;

	const resolveUserLabel = (userId: string | null) => {
		if (!userId) return m.chat_hitl_target_unassigned();
		return users.find((u) => u.id === userId)?.name ?? userId;
	};

	const targetLabel = resolveUserLabel(toAssigneeId);
	const updateAssigneeLabel = resolveUserLabel(updateAssigneeId);

	const changeParts: string[] = [];
	if (updateStatus) {
		changeParts.push(`${m.task_status_label()}: ${formatStatusLabel(updateStatus)}`);
	}
	if (updatePriority) {
		changeParts.push(`${m.task_priority_label()}: ${formatPriorityLabel(updatePriority)}`);
	}
	if (hasAssigneeUpdate) {
		changeParts.push(updateAssigneeLabel);
	}
	const changesSummary = changeParts.join(" · ");

	const settled = approvalState !== "waiting";

	const handleDecision = (approved: boolean) => {
		if (settled || submitting) return;
		setSubmitting(true);
		onRespond(approved);
	};

	return (
		<article
			className="flex flex-col gap-3 rounded-[10px] border p-4"
			style={{
				backgroundColor: "var(--bg-surface)",
				borderColor: "var(--border-hairline)",
				borderLeft: "var(--hitl-tier2-rail)",
			}}
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2">
					<Warning
						size={16}
						weight="regular"
						aria-hidden="true"
						style={{ color: "var(--status-warn)", flexShrink: 0 }}
					/>
					<h4 className="text-[14px] font-medium" style={{ color: "var(--ink-primary)" }}>
						{isBulkCreateMembers
							? m.chat_hitl_bulk_create_members_title()
							: isBulkCreate
								? m.chat_hitl_bulk_create_title()
								: isBulkUpdate
									? m.chat_hitl_bulk_update_title()
									: isBulkReassign
										? m.chat_hitl_bulk_title()
										: m.chat_hitl_unknown_title()}
					</h4>
				</div>
				<Badge tone="warn">{m.chat_hitl_tier2_badge()}</Badge>
			</div>

			<p className="text-[13px]" style={{ color: "var(--ink-secondary)" }}>
				{isBulkCreateMembers
					? m.chat_hitl_bulk_create_members_summary({ count: memberItems.length })
					: isBulkCreate
						? m.chat_hitl_bulk_create_summary({ count: createItems.length })
						: isHeterogeneousUpdate
							? m.chat_hitl_bulk_update_heterogeneous_summary({ count: updateEntries.length })
							: isBulkUpdate
								? m.chat_hitl_bulk_update_summary({
										count: taskIds.length,
										changes: changesSummary || "—",
									})
								: isBulkReassign
									? m.chat_hitl_bulk_summary({ count: taskIds.length, target: targetLabel })
									: m.chat_hitl_unknown_summary({
											tool: String(payload?.params?.toolName ?? toolName),
										})}
			</p>

			{isBulkCreateMembers && memberItems.length > 0 && (
				<ul
					className="flex flex-col gap-1 rounded-[8px] border p-2.5 text-[12.5px]"
					style={{
						backgroundColor: "var(--bg-canvas)",
						borderColor: "var(--border-hairline)",
					}}
				>
					{memberItems.map((member) => {
						const metaParts = [
							member.role,
							member.department,
							`${member.weeklyCapacityHours}h`,
						].filter(Boolean);
						return (
							<li key={member.rowKey} className="flex flex-wrap items-center justify-between gap-2">
								<span className="flex min-w-0 flex-wrap items-center gap-1.5">
									<span className="truncate font-medium" style={{ color: "var(--ink-primary)" }}>
										{member.name}
									</span>
									{member.email && (
										<span className="font-mono text-[12px]" style={{ color: "var(--ink-muted)" }}>
											{member.email}
										</span>
									)}
								</span>
								{metaParts.length > 0 && (
									<span className="shrink-0 text-[12px]" style={{ color: "var(--ink-muted)" }}>
										{metaParts.join(" · ")}
									</span>
								)}
							</li>
						);
					})}
				</ul>
			)}

			{isBulkCreate && createItems.length > 0 && (
				<ul
					className="flex flex-col gap-1 rounded-[8px] border p-2.5 text-[12.5px]"
					style={{
						backgroundColor: "var(--bg-canvas)",
						borderColor: "var(--border-hairline)",
					}}
				>
					{createItems.map((item) => {
						const metaParts: string[] = [];
						if (item.priority) metaParts.push(formatPriorityLabel(item.priority));
						if (item.status) metaParts.push(formatStatusLabel(item.status));
						if (item.hasAssignee) metaParts.push(resolveUserLabel(item.assigneeId));
						if (item.estimatedHours !== undefined) metaParts.push(`${item.estimatedHours}h`);
						return (
							<li key={item.rowKey} className="flex flex-wrap items-center justify-between gap-2">
								<span className="truncate" style={{ color: "var(--ink-primary)" }}>
									{item.title}
								</span>
								{metaParts.length > 0 && (
									<span className="shrink-0 text-[12px]" style={{ color: "var(--ink-muted)" }}>
										{metaParts.join(" · ")}
									</span>
								)}
							</li>
						);
					})}
				</ul>
			)}

			{isHeterogeneousUpdate && (
				<ul
					className="flex flex-col gap-1 rounded-[8px] border p-2.5 text-[12.5px]"
					style={{
						backgroundColor: "var(--bg-canvas)",
						borderColor: "var(--border-hairline)",
					}}
				>
					{updateEntries.map((entry) => {
						const t = tasks.find((item) => item.id === entry.taskId);
						const rowDiffs: string[] = [];
						if (entry.status) {
							const prevStatus = t ? formatStatusLabel(t.status) : "—";
							rowDiffs.push(`${prevStatus} → ${formatStatusLabel(entry.status)}`);
						}
						if (entry.priority) {
							const prevPrio = t ? formatPriorityLabel(t.priority) : "—";
							rowDiffs.push(`${prevPrio} → ${formatPriorityLabel(entry.priority)}`);
						}
						if (entry.hasAssignee) {
							const prevOwner = resolveUserLabel(t?.assigneeId ?? null);
							rowDiffs.push(`${prevOwner} → ${resolveUserLabel(entry.assigneeId)}`);
						}
						return (
							<li key={entry.rowKey} className="flex flex-wrap items-center justify-between gap-2">
								<span className="flex min-w-0 items-center gap-2">
									<span className="font-mono text-[12px]" style={{ color: "var(--ink-secondary)" }}>
										{t ? t.key : entry.taskId}
									</span>
									{t && (
										<span className="truncate" style={{ color: "var(--ink-primary)" }}>
											{t.title}
										</span>
									)}
								</span>
								<span className="shrink-0 text-[12px]" style={{ color: "var(--ink-muted)" }}>
									{rowDiffs.join(" · ")}
								</span>
							</li>
						);
					})}
				</ul>
			)}

			{isBulk && !isHeterogeneousUpdate && taskIds.length > 0 && (
				<ul
					className="flex flex-col gap-1 rounded-[8px] border p-2.5 text-[12.5px]"
					style={{
						backgroundColor: "var(--bg-canvas)",
						borderColor: "var(--border-hairline)",
					}}
				>
					{taskIds.map((id) => {
						const t = tasks.find((item) => item.id === id);
						const rowDiffs: string[] = [];
						if (isBulkReassign) {
							const prevOwner = resolveUserLabel(t?.assigneeId ?? null);
							rowDiffs.push(`${prevOwner} → ${targetLabel}`);
						} else {
							if (updateStatus) {
								const prevStatus = t ? formatStatusLabel(t.status) : "—";
								rowDiffs.push(`${prevStatus} → ${formatStatusLabel(updateStatus)}`);
							}
							if (updatePriority) {
								const prevPrio = t ? formatPriorityLabel(t.priority) : "—";
								rowDiffs.push(`${prevPrio} → ${formatPriorityLabel(updatePriority)}`);
							}
							if (hasAssigneeUpdate) {
								const prevOwner = resolveUserLabel(t?.assigneeId ?? null);
								rowDiffs.push(`${prevOwner} → ${updateAssigneeLabel}`);
							}
						}
						return (
							<li key={id} className="flex flex-wrap items-center justify-between gap-2">
								<span className="flex min-w-0 items-center gap-2">
									<span className="font-mono text-[12px]" style={{ color: "var(--ink-secondary)" }}>
										{t ? t.key : id}
									</span>
									{t && (
										<span className="truncate" style={{ color: "var(--ink-primary)" }}>
											{t.title}
										</span>
									)}
								</span>
								<span className="shrink-0 text-[12px]" style={{ color: "var(--ink-muted)" }}>
									{rowDiffs.join(" · ")}
								</span>
							</li>
						);
					})}
				</ul>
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
						variant="primary"
						disabled={submitting}
						onClick={() => handleDecision(true)}
					>
						{m.chat_hitl_bulk_approve()}
					</Button>
				</div>
			)}
		</article>
	);
}
