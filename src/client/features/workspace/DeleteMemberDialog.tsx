import { useEffect, useId, useState } from "react";
import { formatPercent } from "../../../shared/i18n/format";
import type { DeleteUserPreview, RemoveUserMode, User } from "../../../shared/types";
import { AlertDialog, Badge, Button, Select } from "../../components/ui";
import { fetchUserDeletePreview } from "../../lib/api";
import * as m from "../../paraglide/messages.js";
import { useLocale } from "../../providers/LocaleProvider";

export interface DeleteMemberDialogProps {
	open: boolean;
	user: User | null;
	onClose: () => void;
	onConfirm: (user: User, mode: RemoveUserMode, reassignToUserId?: string) => Promise<void>;
}

export function DeleteMemberDialog({ open, user, onClose, onConfirm }: DeleteMemberDialogProps) {
	const { locale } = useLocale();
	const reassignId = useId();
	const [preview, setPreview] = useState<DeleteUserPreview | null>(null);
	const [loading, setLoading] = useState(false);
	const [previewError, setPreviewError] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);
	const [targetId, setTargetId] = useState("");
	const [submitting, setSubmitting] = useState(false);

	useEffect(() => {
		if (!open || !user) {
			setPreview(null);
			setPreviewError(false);
			setActionError(null);
			return;
		}
		let cancelled = false;
		setLoading(true);
		setPreviewError(false);
		setActionError(null);
		fetchUserDeletePreview(user.id)
			.then((data) => {
				if (cancelled) return;
				setPreview(data);
				setTargetId(data.suggestedReassignees[0]?.userId ?? "");
			})
			.catch(() => {
				if (!cancelled) {
					setPreview(null);
					setPreviewError(true);
				}
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [open, user]);

	if (!user) return null;

	const actionsBlocked = submitting || loading || previewError || preview === null;

	const run = async (mode: RemoveUserMode) => {
		if (actionsBlocked) return;
		setActionError(null);
		setSubmitting(true);
		try {
			await onConfirm(user, mode, mode === "reassign_and_archive" ? targetId : undefined);
			onClose();
		} catch {
			setActionError(m.common_error_generic());
		} finally {
			setSubmitting(false);
		}
	};

	return (
		<AlertDialog
			open={open}
			onClose={onClose}
			title={m.delete_member_title({ name: user.name })}
			closeLabel={m.common_close()}
			tone="danger"
		>
			<div className="flex flex-col gap-4">
				<p className="text-[13.5px]" style={{ color: "var(--ink-secondary)" }}>
					{m.delete_member_warning()}
				</p>

				{/* Blast radius summary */}
				{loading ? (
					<p className="text-[13px]" style={{ color: "var(--ink-muted)" }}>
						{m.delete_member_loading()}
					</p>
				) : previewError ? (
					<p
						role="alert"
						className="rounded-[8px] border px-3 py-2.5 text-[13px]"
						style={{
							backgroundColor: "var(--status-danger-soft)",
							borderColor: "color-mix(in oklch, var(--status-danger) 30%, transparent)",
							color: "var(--status-danger)",
						}}
					>
						{m.delete_member_preview_error()}
					</p>
				) : preview ? (
					<div
						className="flex flex-col gap-2 rounded-[8px] border p-3"
						style={{
							backgroundColor: "var(--bg-canvas)",
							borderColor: "var(--border-hairline)",
						}}
					>
						<div className="flex flex-wrap gap-2">
							<Badge tone="neutral" mono>
								{m.delete_member_blast_tasks({ count: preview.activeTaskCount })}
							</Badge>
							<Badge tone="neutral" mono>
								{m.delete_member_blast_hours({ hours: preview.totalEstimatedHours })}
							</Badge>
							{preview.overdueP0Tasks.length > 0 && (
								<Badge tone="danger" mono>
									{m.delete_member_blast_p0({ count: preview.overdueP0Tasks.length })}
								</Badge>
							)}
						</div>
						{preview.overdueP0Tasks.length > 0 && (
							<ul className="mt-1 flex flex-col gap-1 text-[12.5px]">
								{preview.overdueP0Tasks.map((t) => (
									<li key={t.id} className="flex items-center gap-2">
										<span
											className="font-mono text-[12px]"
											style={{ color: "var(--status-danger)" }}
										>
											{t.key}
										</span>
										<span className="min-w-0 truncate" style={{ color: "var(--ink-primary)" }}>
											{t.title}
										</span>
									</li>
								))}
							</ul>
						)}
					</div>
				) : null}

				{actionError && (
					<p role="alert" className="text-[12.5px]" style={{ color: "var(--status-danger)" }}>
						{actionError}
					</p>
				)}

				{/* Safer Alternative */}
				<section
					className="flex flex-col gap-3 rounded-[8px] border p-3.5"
					style={{
						backgroundColor: "var(--bg-surface)",
						borderColor: "var(--border-strong)",
					}}
				>
					<div>
						<h3 className="text-[13.5px] font-medium" style={{ color: "var(--ink-primary)" }}>
							{m.delete_member_safer_title()}
						</h3>
						<p className="mt-0.5 text-[12.5px]" style={{ color: "var(--ink-secondary)" }}>
							{m.delete_member_safer_body()}
						</p>
					</div>

					{preview && preview.suggestedReassignees.length > 0 ? (
						<div className="flex flex-col gap-2 sm:flex-row sm:items-end">
							<div className="flex-1">
								<Select
									id={reassignId}
									label={m.delete_member_reassign_label()}
									value={targetId}
									onChange={(e) => setTargetId(e.target.value)}
									disabled={actionsBlocked}
								>
									{preview.suggestedReassignees.map((cand) => (
										<option key={cand.userId} value={cand.userId}>
											{cand.user.name} ({formatPercent(cand.workloadPct, locale)})
										</option>
									))}
								</Select>
							</div>
							<Button
								variant="primary"
								disabled={actionsBlocked || !targetId}
								onClick={() => void run("reassign_and_archive")}
							>
								{m.delete_member_reassign_action()}
							</Button>
						</div>
					) : !loading && !previewError && preview ? (
						<p className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
							{m.delete_member_no_targets()}
						</p>
					) : null}

					<div className="flex justify-end">
						<Button
							variant="secondary"
							size="sm"
							disabled={actionsBlocked}
							onClick={() => void run("archive_only")}
						>
							{m.delete_member_archive_action()}
						</Button>
					</div>
				</section>

				{/* Separated Irreversible Hard Delete */}
				<section
					className="flex flex-col gap-2.5 rounded-[8px] border p-3.5"
					style={{
						backgroundColor: "var(--status-danger-soft)",
						borderColor: "color-mix(in oklch, var(--status-danger) 30%, transparent)",
					}}
				>
					<div>
						<h3 className="text-[13.5px] font-medium" style={{ color: "var(--status-danger)" }}>
							{m.delete_member_hard_title()}
						</h3>
						<p className="mt-0.5 text-[12.5px]" style={{ color: "var(--ink-secondary)" }}>
							{m.delete_member_hard_body()}
						</p>
					</div>
					<div className="flex justify-end gap-2">
						<Button variant="ghost" size="sm" onClick={onClose}>
							{m.common_cancel()}
						</Button>
						<Button
							variant="danger"
							size="sm"
							disabled={actionsBlocked}
							onClick={() => void run("hard_delete")}
						>
							{m.delete_member_hard_action()}
						</Button>
					</div>
				</section>
			</div>
		</AlertDialog>
	);
}
