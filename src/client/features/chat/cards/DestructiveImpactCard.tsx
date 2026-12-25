import { CheckCircle, ShieldWarning, XCircle } from "@phosphor-icons/react";
import { useState } from "react";
import type {
	BulkRemoveUsersPreview,
	DeleteUserPreview,
	HitlApprovalPayload,
	User,
} from "../../../../shared/types";
import { Badge, Button } from "../../../components/ui";
import * as m from "../../../paraglide/messages.js";

export interface DestructiveImpactCardProps {
	toolName: string;
	payload: HitlApprovalPayload | null;
	rawInput: Record<string, unknown>;
	users?: readonly User[];
	approvalState: "waiting" | "approved" | "denied" | "done" | "error";
	onRespond: (approved: boolean) => void;
}

function modeLabel(mode: string): string {
	switch (mode) {
		case "hard_delete":
			return m.chat_hitl_mode_hard_delete();
		case "reassign_and_archive":
			return m.chat_hitl_mode_reassign_and_archive();
		default:
			return m.chat_hitl_mode_archive_only();
	}
}

/**
 * Tier-3 Destructive Impact Card.
 * Distinct crimson rail + soft danger header band.
 * NEVER auto-focuses the destructive Approve button.
 */
export function DestructiveImpactCard({
	toolName,
	payload,
	rawInput,
	users = [],
	approvalState,
	onRespond,
}: DestructiveImpactCardProps) {
	const [submitting, setSubmitting] = useState(false);
	const settled = approvalState !== "waiting";

	const handleDecision = (approved: boolean) => {
		if (settled || submitting) return;
		setSubmitting(true);
		onRespond(approved);
	};

	const isRemoveMember = toolName === "workspace_manage_member";
	const isBulkRemoveMembers = toolName === "workspace_bulk_remove_members";
	const isDeleteDoc = toolName === "kb_delete_item";

	const preview = isRemoveMember
		? ((payload?.preview ?? null) as Partial<DeleteUserPreview> | null)
		: null;
	const bulkPreview = isBulkRemoveMembers
		? ((payload?.preview ?? null) as Partial<BulkRemoveUsersPreview> | null)
		: null;
	const rawUserIds =
		isBulkRemoveMembers && Array.isArray(rawInput.userIds)
			? [
					...new Set(
						rawInput.userIds
							.filter((x): x is string => typeof x === "string")
							.map((x) => x.trim())
							.filter(Boolean),
					),
				]
			: [];
	const bulkMembers =
		isBulkRemoveMembers && Array.isArray(bulkPreview?.members) && bulkPreview.members.length > 0
			? bulkPreview.members
			: rawUserIds.map((id) => ({
					id,
					name: users.find((u) => u.id === id)?.name ?? id,
					activeTaskCount: 0,
					totalEstimatedHours: 0,
					overdueP0Count: 0,
				}));
	const bulkCount = bulkMembers.length || Number(payload?.params?.count ?? 0);

	const mode = typeof rawInput.mode === "string" ? rawInput.mode : "archive_only";
	const targetMemberName =
		preview?.user?.name ??
		(typeof rawInput.userId === "string"
			? (users.find((u) => u.id === rawInput.userId)?.name ?? rawInput.userId)
			: "");
	const reassignTargetName =
		mode === "reassign_and_archive" && typeof rawInput.reassignToUserId === "string"
			? (users.find((u) => u.id === rawInput.reassignToUserId)?.name ?? rawInput.reassignToUserId)
			: null;
	const docTitle = String(payload?.params?.title ?? rawInput.id ?? "");
	const docChunks = Number(payload?.params?.chunkCount ?? 0);

	const impactActiveTasks = isBulkRemoveMembers
		? (bulkPreview?.activeTaskCount ?? Number(payload?.params?.activeTaskCount ?? 0))
		: (preview?.activeTaskCount ?? 0);
	const impactHours = isBulkRemoveMembers
		? (bulkPreview?.totalEstimatedHours ?? 0)
		: (preview?.totalEstimatedHours ?? 0);
	const impactOverdueP0 = isBulkRemoveMembers
		? (bulkPreview?.overdueP0Tasks ?? [])
		: (preview?.overdueP0Tasks ?? []);
	const hasMissingBulkPreview =
		isBulkRemoveMembers &&
		(!bulkPreview ||
			typeof bulkPreview.missingPreviewCount !== "number" ||
			bulkPreview.missingPreviewCount > 0);
	const showImpactBlock =
		(isRemoveMember && Boolean(preview)) ||
		(isBulkRemoveMembers && (Boolean(bulkPreview) || hasMissingBulkPreview));

	return (
		<article
			className="overflow-hidden rounded-[10px] border"
			style={{
				backgroundColor: "var(--bg-surface)",
				borderColor: "color-mix(in oklch, var(--status-danger) 30%, var(--border-hairline))",
				borderLeft: "var(--hitl-tier3-rail)",
			}}
		>
			{/* Distinct soft crimson header band */}
			<div
				className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5"
				style={{
					backgroundColor: "var(--status-danger-soft)",
					borderColor: "var(--border-hairline)",
				}}
			>
				<div className="flex items-center gap-2">
					<ShieldWarning
						size={16}
						weight="regular"
						aria-hidden="true"
						style={{ color: "var(--status-danger)", flexShrink: 0 }}
					/>
					<h4 className="text-[14px] font-medium" style={{ color: "var(--ink-primary)" }}>
						{isBulkRemoveMembers
							? m.chat_hitl_bulk_remove_title()
							: isRemoveMember
								? m.chat_hitl_remove_title()
								: isDeleteDoc
									? m.chat_hitl_doc_title()
									: m.chat_hitl_unknown_title()}
					</h4>
				</div>
				<Badge tone="danger">{m.chat_hitl_tier3_badge()}</Badge>
			</div>

			<div className="flex flex-col gap-3 p-4">
				{isRemoveMember && targetMemberName && (
					<div
						className="flex flex-col gap-0.5 text-[13px]"
						style={{ color: "var(--ink-primary)" }}
					>
						<span className="font-medium">
							{m.chat_hitl_target_member({ name: targetMemberName })}
						</span>
						{reassignTargetName && (
							<span className="text-[12.5px]" style={{ color: "var(--ink-secondary)" }}>
								{m.chat_hitl_reassign_to({ name: reassignTargetName })}
							</span>
						)}
					</div>
				)}

				{isBulkRemoveMembers && reassignTargetName && (
					<span className="text-[12.5px]" style={{ color: "var(--ink-secondary)" }}>
						{m.chat_hitl_reassign_to({ name: reassignTargetName })}
					</span>
				)}

				<p className="text-[13px]" style={{ color: "var(--ink-secondary)" }}>
					{isBulkRemoveMembers
						? m.chat_hitl_bulk_remove_summary({ count: bulkCount, mode: modeLabel(mode) })
						: isRemoveMember
							? m.chat_hitl_remove_summary({ mode: modeLabel(mode) })
							: isDeleteDoc
								? m.chat_hitl_doc_summary({ title: docTitle, chunks: docChunks })
								: m.chat_hitl_irreversible_note()}
				</p>

				{isBulkRemoveMembers && bulkMembers.length > 0 && (
					<div className="flex flex-wrap gap-1.5">
						{bulkMembers.map((member) => (
							<Badge key={member.id} tone="neutral">
								{member.name}
							</Badge>
						))}
					</div>
				)}

				{showImpactBlock && (
					<div
						className="flex flex-col gap-2 rounded-[8px] border p-2.5 text-[12.5px]"
						style={{
							backgroundColor: "var(--bg-canvas)",
							borderColor: "var(--border-hairline)",
						}}
					>
						<div className="flex flex-wrap gap-2">
							{(!isBulkRemoveMembers || Boolean(bulkPreview)) && (
								<>
									<Badge tone="neutral" mono>
										{m.delete_member_blast_tasks({ count: impactActiveTasks })}
									</Badge>
									<Badge tone="neutral" mono>
										{m.delete_member_blast_hours({ hours: impactHours })}
									</Badge>
								</>
							)}
							{impactOverdueP0.length > 0 && (
								<Badge tone="danger" mono>
									{m.delete_member_blast_p0({ count: impactOverdueP0.length })}
								</Badge>
							)}
							{hasMissingBulkPreview && (
								<Badge tone="danger">{m.chat_hitl_bulk_bar_tier3_unknown_impact()}</Badge>
							)}
						</div>
						{impactOverdueP0.length > 0 && (
							<ul
								className="flex flex-col gap-1 text-[12px]"
								style={{ color: "var(--status-danger)" }}
							>
								{impactOverdueP0.map((t) => (
									<li key={t.id} className="truncate">
										<span className="font-mono">{t.key}</span> · {t.title}
									</li>
								))}
							</ul>
						)}
					</div>
				)}

				<p className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
					{m.chat_hitl_irreversible_note()}
				</p>

				{settled ? (
					<div
						className="flex items-center gap-2 text-[12.5px] font-medium"
						style={{
							color:
								approvalState === "error"
									? "var(--status-danger)"
									: approvalState === "denied"
										? "var(--ink-muted)"
										: "var(--status-danger)",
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
							{m.chat_hitl_decline()}
						</Button>
						<Button
							size="sm"
							variant="danger"
							disabled={submitting}
							onClick={() => handleDecision(true)}
						>
							{isBulkRemoveMembers
								? m.chat_hitl_bulk_remove_approve({ count: bulkCount })
								: isRemoveMember
									? m.chat_hitl_remove_approve()
									: isDeleteDoc
										? m.chat_hitl_doc_approve()
										: m.chat_hitl_approve()}
						</Button>
					</div>
				)}
			</div>
		</article>
	);
}
