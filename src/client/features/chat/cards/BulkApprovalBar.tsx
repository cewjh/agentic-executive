import { Checks, ShieldWarning } from "@phosphor-icons/react";
import { useId, useState } from "react";
import type { DeleteUserPreview, HitlApprovalPayload } from "../../../../shared/types";
import { Badge, Button } from "../../../components/ui";
import * as m from "../../../paraglide/messages.js";

export interface PendingApprovalItem {
	approvalId: string;
	toolCallId: string;
	toolName: string;
	tier: 2 | 3;
	payload: HitlApprovalPayload | null;
	rawInput: Record<string, unknown>;
}

export interface Tier3AggregateImpact {
	count: number;
	totalActiveTasks: number;
	totalEstimatedHours: number;
	totalOverdueP0: number;
	totalDocChunks: number;
	hasIrreversible: boolean;
	hasUnknownImpact: boolean;
	requiresExplicitCheck: boolean;
}

export function aggregateTier3Impact(items: readonly PendingApprovalItem[]): Tier3AggregateImpact {
	let totalActiveTasks = 0;
	let totalEstimatedHours = 0;
	let totalOverdueP0 = 0;
	let totalDocChunks = 0;
	let hasIrreversible = false;
	let hasUnknownImpact = false;

	for (const item of items) {
		if (item.toolName === "kb_delete_item") {
			hasIrreversible = true;
			const preview = (item.payload?.preview ?? null) as { chunkCount?: unknown } | null;
			const chunkCount =
				typeof preview?.chunkCount === "number"
					? preview.chunkCount
					: typeof item.payload?.params?.chunkCount === "number"
						? item.payload.params.chunkCount
						: 0;
			totalDocChunks += chunkCount;
			continue;
		}

		if (item.rawInput.mode === "hard_delete" || item.payload?.params?.mode === "hard_delete") {
			hasIrreversible = true;
		}

		const hasPreview = Boolean(item.payload?.preview && typeof item.payload.preview === "object");
		if (!hasPreview) {
			hasUnknownImpact = true;
		}

		const preview = (item.payload?.preview ?? null) as Partial<DeleteUserPreview> | null;
		const activeTasks =
			typeof preview?.activeTaskCount === "number"
				? preview.activeTaskCount
				: typeof item.payload?.params?.activeTaskCount === "number"
					? item.payload.params.activeTaskCount
					: 0;
		const estHours =
			typeof preview?.totalEstimatedHours === "number" ? preview.totalEstimatedHours : 0;
		const overdueP0 = Array.isArray(preview?.overdueP0Tasks)
			? preview.overdueP0Tasks.length
			: typeof item.payload?.params?.overdueP0Count === "number"
				? item.payload.params.overdueP0Count
				: 0;

		totalActiveTasks += activeTasks;
		totalEstimatedHours += estHours;
		totalOverdueP0 += overdueP0;
	}

	const roundedEstimatedHours = Math.round(totalEstimatedHours * 10) / 10;
	const requiresExplicitCheck =
		totalActiveTasks > 0 ||
		totalOverdueP0 > 0 ||
		totalDocChunks > 0 ||
		hasIrreversible ||
		hasUnknownImpact;

	return {
		count: items.length,
		totalActiveTasks,
		totalEstimatedHours: roundedEstimatedHours,
		totalOverdueP0,
		totalDocChunks,
		hasIrreversible,
		hasUnknownImpact,
		requiresExplicitCheck,
	};
}

export interface BulkApprovalBarProps {
	tier: 2 | 3;
	items: readonly PendingApprovalItem[];
	onRespondAll: (approvalIds: readonly string[], approved: boolean) => void;
}

/**
 * Risk-aware bulk HITL approval bar.
 * - Never merges Tier 2 and Tier 3 into one shared approve action.
 * - For Tier 3, renders a Unified Aggregate Impact Summary and gates Confirm All
 *   behind an explicit unchecked checkbox whenever blast radius > 0 or irreversible.
 * - Never auto-focuses destructive confirm buttons (Invariant #15).
 */
export function BulkApprovalBar({ tier, items, onRespondAll }: BulkApprovalBarProps) {
	const [submitting, setSubmitting] = useState(false);
	const [acknowledged, setAcknowledged] = useState(false);
	const ackCheckboxId = useId();

	const approvalIds = items.map((item) => item.approvalId);

	if (items.length < 2) {
		return null;
	}

	const isTier3 = tier === 3;
	const impact = isTier3 ? aggregateTier3Impact(items) : null;
	const confirmDisabled = submitting || Boolean(impact?.requiresExplicitCheck && !acknowledged);

	const handleBulkRespond = (approved: boolean) => {
		if (submitting) return;
		if (approved && impact?.requiresExplicitCheck && !acknowledged) return;
		setSubmitting(true);
		onRespondAll(approvalIds, approved);
	};

	if (isTier3 && impact) {
		return (
			<section
				aria-label={m.chat_hitl_bulk_bar_tier3_title({ count: impact.count })}
				className="flex flex-col gap-2.5 overflow-hidden rounded-[10px] border p-3.5"
				style={{
					backgroundColor: "var(--status-danger-soft)",
					borderColor: "color-mix(in oklch, var(--status-danger) 30%, var(--border-hairline))",
					borderLeft: "var(--hitl-tier3-rail)",
				}}
			>
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex items-center gap-2">
						<ShieldWarning
							size={16}
							weight="regular"
							aria-hidden="true"
							style={{ color: "var(--status-danger)", flexShrink: 0 }}
						/>
						<span className="text-[13px] font-medium" style={{ color: "var(--ink-primary)" }}>
							{m.chat_hitl_bulk_bar_tier3_title({ count: impact.count })}
						</span>
					</div>
					<Badge tone="danger">{m.chat_hitl_tier3_badge()}</Badge>
				</div>

				<div className="flex flex-wrap gap-1.5 text-[12px]">
					{!impact.requiresExplicitCheck ? (
						<span style={{ color: "var(--ink-secondary)" }}>
							{m.chat_hitl_bulk_bar_tier3_zero_impact()}
						</span>
					) : (
						<>
							{impact.totalActiveTasks > 0 && (
								<Badge tone="neutral" mono>
									{m.delete_member_blast_tasks({ count: impact.totalActiveTasks })}
								</Badge>
							)}
							{impact.totalEstimatedHours > 0 && (
								<Badge tone="neutral" mono>
									{m.delete_member_blast_hours({ hours: impact.totalEstimatedHours })}
								</Badge>
							)}
							{impact.totalOverdueP0 > 0 && (
								<Badge tone="danger" mono>
									{m.delete_member_blast_p0({ count: impact.totalOverdueP0 })}
								</Badge>
							)}
							{impact.totalDocChunks > 0 && (
								<Badge tone="danger" mono>
									{m.chat_hitl_bulk_bar_tier3_chunks({ count: impact.totalDocChunks })}
								</Badge>
							)}
							{impact.hasIrreversible && (
								<Badge tone="danger">{m.chat_hitl_bulk_bar_tier3_irreversible()}</Badge>
							)}
							{impact.hasUnknownImpact && (
								<Badge tone="danger">{m.chat_hitl_bulk_bar_tier3_unknown_impact()}</Badge>
							)}
						</>
					)}
				</div>

				{impact.requiresExplicitCheck && (
					<label
						htmlFor={ackCheckboxId}
						className="flex cursor-pointer items-start gap-2 text-[12px]"
						style={{ color: "var(--ink-primary)" }}
					>
						<input
							id={ackCheckboxId}
							type="checkbox"
							checked={acknowledged}
							onChange={(e) => setAcknowledged(e.target.checked)}
							className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--status-danger)]"
						/>
						<span>{m.chat_hitl_bulk_bar_tier3_ack({ count: impact.count })}</span>
					</label>
				)}

				<div className="flex flex-wrap justify-end gap-2">
					<Button
						size="sm"
						variant="secondary"
						disabled={submitting}
						onClick={() => handleBulkRespond(false)}
					>
						{m.chat_hitl_bulk_bar_decline_all()}
					</Button>
					<Button
						size="sm"
						variant="danger"
						disabled={confirmDisabled}
						onClick={() => handleBulkRespond(true)}
					>
						{m.chat_hitl_bulk_bar_confirm_all({ count: impact.count })}
					</Button>
				</div>
			</section>
		);
	}

	return (
		<section
			aria-label={m.chat_hitl_bulk_bar_tier2_title({ count: items.length })}
			className="flex flex-wrap items-center justify-between gap-2.5 rounded-[10px] border px-3.5 py-2.5"
			style={{
				backgroundColor: "var(--bg-surface)",
				borderColor: "var(--border-hairline)",
				borderLeft: "var(--hitl-tier2-rail)",
			}}
		>
			<div className="flex items-center gap-2">
				<Checks
					size={16}
					weight="regular"
					aria-hidden="true"
					style={{ color: "var(--status-warn)", flexShrink: 0 }}
				/>
				<span className="text-[13px] font-medium" style={{ color: "var(--ink-primary)" }}>
					{m.chat_hitl_bulk_bar_tier2_title({ count: items.length })}
				</span>
				<Badge tone="warn">{m.chat_hitl_tier2_badge()}</Badge>
			</div>
			<div className="flex flex-wrap items-center gap-2">
				<Button
					size="sm"
					variant="secondary"
					disabled={submitting}
					onClick={() => handleBulkRespond(false)}
				>
					{m.chat_hitl_bulk_bar_decline_all()}
				</Button>
				<Button
					size="sm"
					variant="primary"
					disabled={submitting}
					onClick={() => handleBulkRespond(true)}
				>
					{m.chat_hitl_bulk_bar_approve_all({ count: items.length })}
				</Button>
			</div>
		</section>
	);
}
