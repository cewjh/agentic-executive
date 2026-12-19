import { Warning } from "@phosphor-icons/react";
import { useState } from "react";
import type { KbMemory } from "../../../shared/types";
import { Badge, Button } from "../../components/ui";
import * as m from "../../paraglide/messages.js";

export interface ConflictCardProps {
	memory: KbMemory;
	existingMemory: KbMemory | undefined;
	onResolve: (id: string, resolution: "replace_old" | "keep_both" | "cancel") => Promise<void>;
}

/** Tier-2 Conflict Card (3px left --status-warn rail; never silently overwrites). */
export function ConflictCard({ memory, existingMemory, onResolve }: ConflictCardProps) {
	const [busy, setBusy] = useState(false);

	const run = async (resolution: "replace_old" | "keep_both" | "cancel") => {
		setBusy(true);
		try {
			await onResolve(memory.id, resolution);
		} finally {
			setBusy(false);
		}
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
			<div className="flex items-center justify-between gap-2">
				<div className="flex items-center gap-2">
					<Warning
						size={16}
						weight="regular"
						aria-hidden="true"
						style={{ color: "var(--status-warn)", flexShrink: 0 }}
					/>
					<h3 className="text-[14px] font-medium" style={{ color: "var(--ink-primary)" }}>
						{m.kb_conflict_title()}
					</h3>
				</div>
				<Badge tone="warn">{m.kb_mem_status_pending_conflict()}</Badge>
			</div>

			<div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
				{existingMemory && (
					<div
						className="rounded-[8px] border p-3"
						style={{ backgroundColor: "var(--bg-canvas)", borderColor: "var(--border-hairline)" }}
					>
						<span className="mb-1 block text-[12px]" style={{ color: "var(--ink-muted)" }}>
							{m.kb_conflict_existing_label()}
						</span>
						<p className="break-words text-[13px]" style={{ color: "var(--ink-secondary)" }}>
							{existingMemory.content}
						</p>
					</div>
				)}
				<div
					className="rounded-[8px] border p-3"
					style={{
						backgroundColor: "var(--status-warn-soft)",
						borderColor: "color-mix(in oklch, var(--status-warn) 25%, transparent)",
					}}
				>
					<span className="mb-1 block text-[12px]" style={{ color: "var(--status-warn)" }}>
						{m.kb_conflict_new_label()}
					</span>
					<p className="break-words text-[13px]" style={{ color: "var(--ink-primary)" }}>
						{memory.content}
					</p>
				</div>
			</div>

			<div className="flex flex-wrap justify-end gap-2">
				<Button size="sm" variant="ghost" disabled={busy} onClick={() => void run("cancel")}>
					{m.kb_conflict_cancel()}
				</Button>
				<Button size="sm" variant="secondary" disabled={busy} onClick={() => void run("keep_both")}>
					{m.kb_conflict_keep_both()}
				</Button>
				<Button size="sm" variant="primary" disabled={busy} onClick={() => void run("replace_old")}>
					{m.kb_conflict_replace()}
				</Button>
			</div>
		</article>
	);
}
