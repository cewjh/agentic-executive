import { CheckCircle, WarningCircle } from "@phosphor-icons/react";
import type { KbDocumentStatus } from "../../../../shared/types";
import { Button } from "../../../components/ui";
import * as m from "../../../paraglide/messages.js";
import { IngestProgressCard } from "../../knowledge/IngestProgressCard";

export interface KnowledgeIngestCardProps {
	workflowId?: string;
	filename: string;
	duplicate?: boolean;
	docStatus?: KbDocumentStatus;
	onComplete: () => void;
	onOpenKnowledge: () => void;
}

export function KnowledgeIngestCard({
	workflowId,
	filename,
	duplicate,
	docStatus,
	onComplete,
	onOpenKnowledge,
}: KnowledgeIngestCardProps) {
	if (docStatus === "active" || docStatus === "superseded" || docStatus === "deleted") {
		return (
			<div
				className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border px-3.5 py-2.5 text-[13px]"
				style={{
					backgroundColor: "var(--bg-surface)",
					borderColor: "var(--border-hairline)",
				}}
			>
				<span className="flex min-w-0 items-center gap-2" style={{ color: "var(--status-safe)" }}>
					<CheckCircle size={15} weight="regular" aria-hidden="true" style={{ flexShrink: 0 }} />
					<span className="truncate">{m.kb_ingest_done()}</span>
				</span>
				<Button size="sm" variant="ghost" onClick={onOpenKnowledge}>
					{m.chat_card_open_kb()}
				</Button>
			</div>
		);
	}

	if (docStatus === "failed") {
		return (
			<div
				className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border px-3.5 py-2.5 text-[13px]"
				style={{
					backgroundColor: "var(--bg-surface)",
					borderColor: "var(--border-hairline)",
				}}
			>
				<span className="flex min-w-0 items-center gap-2" style={{ color: "var(--status-danger)" }}>
					<WarningCircle size={15} weight="regular" aria-hidden="true" style={{ flexShrink: 0 }} />
					<span className="truncate">{m.kb_ingest_failed({ code: "KB_INGEST_FAILED" })}</span>
				</span>
				<Button size="sm" variant="ghost" onClick={onOpenKnowledge}>
					{m.chat_card_open_kb()}
				</Button>
			</div>
		);
	}

	if (duplicate || !workflowId) {
		return (
			<div
				className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border px-3.5 py-2.5 text-[13px]"
				style={{
					backgroundColor: "var(--bg-surface)",
					borderColor: "var(--border-hairline)",
				}}
			>
				<span className="flex min-w-0 items-center gap-2" style={{ color: "var(--ink-secondary)" }}>
					<CheckCircle
						size={15}
						weight="regular"
						aria-hidden="true"
						style={{ color: "var(--status-safe)", flexShrink: 0 }}
					/>
					<span className="truncate">{m.chat_kb_ingest_duplicate()}</span>
				</span>
				<Button size="sm" variant="ghost" onClick={onOpenKnowledge}>
					{m.chat_card_open_kb()}
				</Button>
			</div>
		);
	}

	return (
		<div className="flex flex-col gap-2">
			<IngestProgressCard workflowId={workflowId} filename={filename} onComplete={onComplete} />
			<div className="flex justify-end">
				<Button size="sm" variant="ghost" onClick={onOpenKnowledge}>
					{m.chat_card_open_kb()}
				</Button>
			</div>
		</div>
	);
}
