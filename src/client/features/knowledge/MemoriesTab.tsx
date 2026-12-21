import { Brain, PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import { type FormEvent, useId, useMemo, useState } from "react";
import { MAX_WORKSPACE_KB_MEMORIES } from "../../../shared/constants";
import type { KbMemory, KbMemoryKind } from "../../../shared/types";
import { Badge, Button, EmptyState, Select, Textarea } from "../../components/ui";
import * as m from "../../paraglide/messages.js";
import { ConflictCard } from "./ConflictCard";

export interface MemoriesTabProps {
	memories: readonly KbMemory[];
	maxMemories?: number;
	onAdd: (payload: { kind: KbMemoryKind; content: string }) => Promise<boolean>;
	onResolveConflict: (
		id: string,
		resolution: "replace_old" | "keep_both" | "cancel",
	) => Promise<void>;
	onInspect: (memoryId: string) => void;
	onDelete: (memory: KbMemory) => Promise<void>;
}

const KINDS: readonly KbMemoryKind[] = ["fact", "preference", "rule", "episode"];

export function memoryKindLabel(kind: KbMemoryKind): string {
	switch (kind) {
		case "fact":
			return m.kb_mem_kind_fact();
		case "preference":
			return m.kb_mem_kind_preference();
		case "rule":
			return m.kb_mem_kind_rule();
		case "episode":
			return m.kb_mem_kind_episode();
	}
}

function memoryStatusLabel(status: KbMemory["status"]): string {
	switch (status) {
		case "active":
			return m.kb_mem_status_active();
		case "pending_conflict":
			return m.kb_mem_status_pending_conflict();
		case "superseded":
			return m.kb_mem_status_superseded();
		case "deleted":
			return m.kb_mem_status_deleted();
	}
}

export function MemoriesTab({
	memories,
	maxMemories = MAX_WORKSPACE_KB_MEMORIES,
	onAdd,
	onResolveConflict,
	onInspect,
	onDelete,
}: MemoriesTabProps) {
	const idPrefix = useId();
	const [content, setContent] = useState("");
	const [kind, setKind] = useState<KbMemoryKind>("rule");
	const [saving, setSaving] = useState(false);

	const byId = useMemo(() => new Map(memories.map((mem) => [mem.id, mem])), [memories]);
	const conflicts = memories.filter((mem) => mem.status === "pending_conflict");
	const regular = memories.filter((mem) => mem.status !== "pending_conflict");
	const activeMemCount = memories.filter(
		(mem) => mem.status === "active" || mem.status === "pending_conflict",
	).length;
	const limitReached = activeMemCount >= maxMemories;

	const handleSubmit = async (e: FormEvent) => {
		e.preventDefault();
		if (!content.trim() || limitReached) return;
		setSaving(true);
		try {
			const ok = await onAdd({ kind, content: content.trim() });
			if (ok) {
				setContent("");
			}
		} finally {
			setSaving(false);
		}
	};

	return (
		<div className="flex flex-col gap-4">
			{/* Quick Add Memory Form */}
			<form
				onSubmit={(e) => void handleSubmit(e)}
				className="flex flex-col gap-3 rounded-[10px] border p-4"
				style={{
					backgroundColor: "var(--bg-surface)",
					borderColor: "var(--border-hairline)",
				}}
			>
				<div className="flex items-center justify-between gap-2">
					<h2 className="text-[14px] font-medium" style={{ color: "var(--ink-primary)" }}>
						{m.kb_mem_add_title()}
					</h2>
					<span
						className="font-mono text-[12px] tabular-nums"
						style={{ color: limitReached ? "var(--status-warn)" : "var(--ink-muted)" }}
					>
						{m.kb_mem_quota_hint({ used: activeMemCount, limit: maxMemories })}
					</span>
				</div>
				<Textarea
					id={`${idPrefix}-content`}
					label={m.kb_mem_content_label()}
					value={content}
					onChange={(e) => setContent(e.target.value)}
					required
					maxLength={2000}
					disabled={limitReached}
				/>
				{limitReached && (
					<p role="status" className="text-[12px]" style={{ color: "var(--status-warn)" }}>
						{m.kb_mem_limit_reached({ limit: maxMemories })}
					</p>
				)}
				<div className="flex flex-wrap items-end justify-between gap-2">
					<div className="w-44">
						<Select
							id={`${idPrefix}-kind`}
							label={m.kb_mem_kind_label()}
							value={kind}
							onChange={(e) => setKind(e.target.value as KbMemoryKind)}
							disabled={limitReached}
						>
							{KINDS.map((k) => (
								<option key={k} value={k}>
									{memoryKindLabel(k)}
								</option>
							))}
						</Select>
					</div>
					<Button
						variant="primary"
						size="sm"
						type="submit"
						disabled={saving || limitReached || !content.trim()}
					>
						<Plus size={14} weight="regular" aria-hidden="true" />
						{m.common_save()}
					</Button>
				</div>
			</form>

			{/* Pending Conflict Cards */}
			{conflicts.map((mem) => (
				<ConflictCard
					key={mem.id}
					memory={mem}
					existingMemory={mem.conflictWithId ? byId.get(mem.conflictWithId) : undefined}
					onResolve={onResolveConflict}
				/>
			))}

			{/* Active / Superseded Memory List */}
			{regular.length === 0 && conflicts.length === 0 ? (
				<EmptyState
					icon={<Brain size={20} weight="regular" aria-hidden="true" />}
					title={m.kb_mem_empty()}
				/>
			) : (
				<div className="flex flex-col gap-2">
					{regular.map((mem) => (
						<article
							key={mem.id}
							className="flex items-start justify-between gap-3 rounded-[10px] border p-3.5"
							style={{
								backgroundColor: "var(--bg-surface)",
								borderColor: "var(--border-hairline)",
							}}
						>
							<div className="flex min-w-0 flex-1 flex-col gap-1.5">
								<div className="flex flex-wrap items-center gap-1.5">
									<Badge tone="neutral">{memoryKindLabel(mem.kind)}</Badge>
									<Badge tone={mem.status === "active" ? "safe" : "neutral"}>
										{memoryStatusLabel(mem.status)}
									</Badge>
									<span className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
										{m.kb_mem_source_label({ source: mem.source })}
									</span>
								</div>
								<p className="break-words text-[13.5px]" style={{ color: "var(--ink-primary)" }}>
									{mem.content}
								</p>
							</div>
							<div className="flex shrink-0 items-center gap-1">
								<button
									type="button"
									aria-label={m.common_edit()}
									onClick={() => onInspect(mem.id)}
									className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] transition-[background-color] duration-150 hover:bg-[var(--bg-surface-active)]"
									style={{ color: "var(--ink-secondary)" }}
								>
									<PencilSimple size={14} weight="regular" aria-hidden="true" />
								</button>
								<button
									type="button"
									aria-label={m.common_delete()}
									onClick={() => void onDelete(mem)}
									className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] transition-[background-color,color] duration-150 hover:bg-[var(--status-danger-soft)] hover:text-[var(--status-danger)]"
									style={{ color: "var(--ink-secondary)" }}
								>
									<Trash size={14} weight="regular" aria-hidden="true" />
								</button>
							</div>
						</article>
					))}
				</div>
			)}
		</div>
	);
}
