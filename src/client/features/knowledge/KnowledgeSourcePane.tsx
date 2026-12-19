import { DownloadSimple } from "@phosphor-icons/react";
import { type FormEvent, useEffect, useId, useState } from "react";
import type { KbDocument, KbDocumentChunk, KbMemory, KbMemoryKind } from "../../../shared/types";
import { Badge, Button, Select, Textarea } from "../../components/ui";
import { fetchKbDocumentDetail } from "../../lib/api";
import * as m from "../../paraglide/messages.js";
import type { SidePaneTarget } from "../../providers/ShellProvider";
import { memoryKindLabel } from "./MemoriesTab";

export interface KnowledgeSourcePaneProps {
	target: SidePaneTarget;
	memories: readonly KbMemory[];
	onUpdateMemory: (id: string, payload: { kind: KbMemoryKind; content: string }) => Promise<void>;
}

const KINDS: readonly KbMemoryKind[] = ["fact", "preference", "rule", "episode"];

export function KnowledgeSourcePane({
	target,
	memories,
	onUpdateMemory,
}: KnowledgeSourcePaneProps) {
	const idPrefix = useId();
	const [docDetail, setDocDetail] = useState<{
		document: KbDocument;
		chunks: KbDocumentChunk[];
	} | null>(null);
	const [loading, setLoading] = useState(false);
	const [docError, setDocError] = useState(false);

	const memory =
		target?.kind === "kb-memory" ? memories.find((x) => x.id === target.memoryId) : null;
	const [editContent, setEditContent] = useState("");
	const [editKind, setEditKind] = useState<KbMemoryKind>("fact");
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		if (target?.kind !== "kb-doc") {
			setDocDetail(null);
			setDocError(false);
			return;
		}
		let cancelled = false;
		setLoading(true);
		setDocError(false);
		fetchKbDocumentDetail(target.documentId)
			.then((res) => {
				if (!cancelled) setDocDetail(res);
			})
			.catch(() => {
				if (!cancelled) {
					setDocDetail(null);
					setDocError(true);
				}
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [target]);

	useEffect(() => {
		if (memory) {
			setEditContent(memory.content);
			setEditKind(memory.kind);
		}
	}, [memory]);

	if (target?.kind === "kb-doc") {
		if (loading) {
			return (
				<p className="text-[13px]" style={{ color: "var(--ink-muted)" }}>
					{m.common_loading()}
				</p>
			);
		}
		if (docError) {
			return (
				<p role="alert" className="text-[13px]" style={{ color: "var(--status-danger)" }}>
					{m.kb_error_generic()}
				</p>
			);
		}
		if (!docDetail) {
			return (
				<p className="text-[13px]" style={{ color: "var(--ink-muted)" }}>
					{m.kb_doc_empty()}
				</p>
			);
		}
		return (
			<div className="flex flex-col gap-4">
				<div>
					<h3
						className="break-words text-[15px] font-medium"
						style={{ color: "var(--ink-primary)" }}
					>
						{docDetail.document.title}
					</h3>
					<p
						className="mt-0.5 truncate font-mono text-[12px]"
						style={{ color: "var(--ink-muted)" }}
					>
						{docDetail.document.filename}
					</p>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<Badge tone="neutral" mono>
						{m.kb_doc_chunks_count({ count: docDetail.chunks.length })}
					</Badge>
					<a
						href={`/api/kb/documents/${encodeURIComponent(docDetail.document.id)}/file`}
						className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border px-2.5 text-[12px] font-medium transition-[background-color] duration-150 hover:bg-[var(--bg-surface-hover)]"
						style={{
							backgroundColor: "var(--bg-surface)",
							borderColor: "var(--border-strong)",
							color: "var(--ink-primary)",
						}}
					>
						<DownloadSimple size={14} weight="regular" aria-hidden="true" />
						{m.kb_doc_download()}
					</a>
				</div>
				{docDetail.chunks.length === 0 ? (
					<p className="text-[13px]" style={{ color: "var(--ink-muted)" }}>
						{m.kb_doc_no_chunks()}
					</p>
				) : (
					<div className="flex flex-col gap-2">
						{docDetail.chunks.map((ch) => (
							<article
								key={ch.id}
								className="rounded-[8px] border p-3"
								style={{
									backgroundColor: "var(--bg-canvas)",
									borderColor: "var(--border-hairline)",
								}}
							>
								<div className="mb-1 flex items-center justify-between gap-2 text-[12px]">
									<span className="font-mono" style={{ color: "var(--ink-muted)" }}>
										#{ch.chunkIndex}
									</span>
									{ch.heading && (
										<span
											className="truncate font-medium"
											style={{ color: "var(--ink-secondary)" }}
										>
											{ch.heading}
										</span>
									)}
								</div>
								<p
									className="whitespace-pre-wrap break-words text-[12.5px] leading-relaxed"
									style={{ color: "var(--ink-primary)" }}
								>
									{ch.content}
								</p>
							</article>
						))}
					</div>
				)}
			</div>
		);
	}

	if (target?.kind === "kb-memory") {
		if (!memory) {
			return (
				<p className="text-[13px]" style={{ color: "var(--ink-muted)" }}>
					{m.kb_mem_empty()}
				</p>
			);
		}
		const handleSubmit = async (e: FormEvent) => {
			e.preventDefault();
			if (!editContent.trim()) return;
			setSaving(true);
			try {
				await onUpdateMemory(memory.id, { kind: editKind, content: editContent.trim() });
			} finally {
				setSaving(false);
			}
		};
		return (
			<form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3.5">
				<div className="flex items-center gap-2">
					<Badge tone="neutral">{memoryKindLabel(memory.kind)}</Badge>
					<span className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
						{m.kb_mem_source_label({ source: memory.source })}
					</span>
				</div>
				<Select
					id={`${idPrefix}-kind`}
					label={m.kb_mem_kind_label()}
					value={editKind}
					onChange={(e) => setEditKind(e.target.value as KbMemoryKind)}
				>
					{KINDS.map((k) => (
						<option key={k} value={k}>
							{memoryKindLabel(k)}
						</option>
					))}
				</Select>
				<Textarea
					id={`${idPrefix}-content`}
					label={m.kb_mem_content_label()}
					value={editContent}
					onChange={(e) => setEditContent(e.target.value)}
					required
				/>
				<Button variant="primary" size="sm" type="submit" disabled={saving || !editContent.trim()}>
					{m.common_save()}
				</Button>
			</form>
		);
	}

	return null;
}
