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
	const toAssigneeId = typeof rawInput.toAssigneeId === "string" ? rawInput.toAssigneeId : null;
	const targetUser = toAssigneeId ? users.find((u) => u.id === toAssigneeId) : null;
	const targetLabel = targetUser
		? targetUser.name
		: toAssigneeId
			? toAssigneeId
			: m.chat_hitl_target_unassigned();

	const settled = approvalState !== "waiting";

	const handleDecision = (approved: boolean) => {
		if (settled || submitting) return;
		setSubmitting(true);
		onRespond(approved);
	};

	const isBulk = toolName === "workspace_bulk_reassign";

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
						{isBulk ? m.chat_hitl_bulk_title() : m.chat_hitl_unknown_title()}
					</h4>
				</div>
				<Badge tone="warn">{m.chat_hitl_tier2_badge()}</Badge>
			</div>

			<p className="text-[13px]" style={{ color: "var(--ink-secondary)" }}>
				{isBulk
					? m.chat_hitl_bulk_summary({ count: taskIds.length, target: targetLabel })
					: m.chat_hitl_unknown_summary({ tool: String(payload?.params?.toolName ?? toolName) })}
			</p>

			{isBulk && taskIds.length > 0 && (
				<ul
					className="flex flex-col gap-1 rounded-[8px] border p-2.5 text-[12.5px]"
					style={{
						backgroundColor: "var(--bg-canvas)",
						borderColor: "var(--border-hairline)",
					}}
				>
					{taskIds.map((id) => {
						const t = tasks.find((item) => item.id === id);
						const prevOwner = t?.assigneeId
							? (users.find((u) => u.id === t.assigneeId)?.name ?? t.assigneeId)
							: m.chat_hitl_target_unassigned();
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
									{prevOwner} → {targetLabel}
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
