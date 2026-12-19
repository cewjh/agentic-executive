import { ArrowCounterClockwise, ArrowUpRight, CheckCircle } from "@phosphor-icons/react";
import { useState } from "react";
import { Badge, Button } from "../../../components/ui";
import * as m from "../../../paraglide/messages.js";

export interface UndoReceiptBarProps {
	summary: string;
	auditId?: string;
	undoScope?: "workspace" | "kb";
	onUndo?: (auditId: string, scope: "workspace" | "kb") => Promise<boolean>;
	onInspect?: () => void;
	inspectLabel?: string;
}

/**
 * Tier-1 compact receipt bar for reversible single writes.
 * Locks after undo and renders an immutable past-tense badge.
 */
export function UndoReceiptBar({
	summary,
	auditId,
	undoScope = "workspace",
	onUndo,
	onInspect,
	inspectLabel,
}: UndoReceiptBarProps) {
	const [busy, setBusy] = useState(false);
	const [undone, setUndone] = useState(false);

	const handleUndo = async () => {
		if (!auditId || !onUndo || undone || busy) return;
		setBusy(true);
		try {
			const ok = await onUndo(auditId, undoScope);
			if (ok) setUndone(true);
		} finally {
			setBusy(false);
		}
	};

	return (
		<div
			className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border px-3 py-2 text-[13px]"
			style={{
				backgroundColor: "var(--bg-surface)",
				borderColor: "var(--border-hairline)",
			}}
		>
			<div className="flex min-w-0 items-center gap-2">
				<CheckCircle
					size={15}
					weight="regular"
					aria-hidden="true"
					style={{ color: undone ? "var(--ink-muted)" : "var(--status-safe)", flexShrink: 0 }}
				/>
				<span
					className={`min-w-0 break-words ${undone ? "line-through" : ""}`}
					style={{ color: undone ? "var(--ink-muted)" : "var(--ink-primary)" }}
				>
					{summary}
				</span>
				{undone && <Badge tone="neutral">{m.chat_card_receipt_undone()}</Badge>}
			</div>

			<div className="flex shrink-0 items-center gap-1.5">
				{auditId && onUndo && !undone && (
					<Button size="sm" variant="secondary" disabled={busy} onClick={() => void handleUndo()}>
						<ArrowCounterClockwise size={13} weight="regular" aria-hidden="true" />
						{m.common_undo()}
					</Button>
				)}
				{onInspect && !undone && (
					<Button size="sm" variant="ghost" onClick={onInspect}>
						{inspectLabel ?? m.chat_card_inspect()}
						<ArrowUpRight size={13} weight="regular" aria-hidden="true" />
					</Button>
				)}
			</div>
		</div>
	);
}
