import { CheckCircle } from "@phosphor-icons/react";
import { useState } from "react";
import type { KbMemory } from "../../../../shared/types";
import { Badge } from "../../../components/ui";
import * as m from "../../../paraglide/messages.js";
import { ConflictCard } from "../../knowledge/ConflictCard";

export interface ConflictMemoryCardProps {
	memory: KbMemory;
	existingMemory: KbMemory | undefined;
	onResolve: (id: string, resolution: "replace_old" | "keep_both" | "cancel") => Promise<boolean>;
}

/**
 * Chat-embedded Tier-2 memory conflict card that locks into an immutable
 * receipt once resolved.
 */
export function ConflictMemoryCard({ memory, existingMemory, onResolve }: ConflictMemoryCardProps) {
	const [resolvedLabel, setResolvedLabel] = useState<string | null>(null);

	if (resolvedLabel) {
		return (
			<div
				className="flex flex-wrap items-center gap-2 rounded-[8px] border px-3 py-2 text-[13px]"
				style={{
					backgroundColor: "var(--bg-surface)",
					borderColor: "var(--border-hairline)",
				}}
			>
				<CheckCircle
					size={15}
					weight="regular"
					aria-hidden="true"
					style={{ color: "var(--status-safe)", flexShrink: 0 }}
				/>
				<span style={{ color: "var(--ink-primary)" }}>{resolvedLabel}</span>
				<Badge tone="safe">{m.chat_card_receipt_approved()}</Badge>
			</div>
		);
	}

	return (
		<ConflictCard
			memory={memory}
			existingMemory={existingMemory}
			onResolve={async (id, resolution) => {
				const ok = await onResolve(id, resolution);
				if (ok) {
					setResolvedLabel(m.kb_conflict_resolved_toast());
				}
			}}
		/>
	);
}
