import { DownloadSimple, FileText, Trash } from "@phosphor-icons/react";
import { MAX_WORKSPACE_KB_DOCS } from "../../../shared/constants";
import { formatDate } from "../../../shared/i18n/format";
import type { KbDocument } from "../../../shared/types";
import { Badge, EmptyState } from "../../components/ui";
import * as m from "../../paraglide/messages.js";
import { useLocale } from "../../providers/LocaleProvider";
import { IngestProgressCard } from "./IngestProgressCard";
import { UploadDropzone } from "./UploadDropzone";

export interface DocumentsTabProps {
	documents: readonly KbDocument[];
	activeIngests: ReadonlyArray<{ workflowId: string; filename: string }>;
	maxDocs?: number;
	onUpload: (file: File) => Promise<void>;
	onIngestComplete: (workflowId: string) => void;
	onInspect: (documentId: string) => void;
	onDelete: (doc: KbDocument) => Promise<void>;
}

function statusBadge(status: KbDocument["status"]) {
	switch (status) {
		case "active":
			return { tone: "safe" as const, label: m.kb_doc_status_active() };
		case "indexing":
			return { tone: "accent" as const, label: m.kb_doc_status_indexing() };
		case "superseded":
			return { tone: "neutral" as const, label: m.kb_doc_status_superseded() };
		case "failed":
			return { tone: "danger" as const, label: m.kb_doc_status_failed() };
		case "deleted":
			return { tone: "neutral" as const, label: m.kb_doc_status_deleted() };
	}
}

export function DocumentsTab({
	documents,
	activeIngests,
	maxDocs = MAX_WORKSPACE_KB_DOCS,
	onUpload,
	onIngestComplete,
	onInspect,
	onDelete,
}: DocumentsTabProps) {
	const { locale } = useLocale();
	const activeDocCount = documents.filter(
		(doc) => doc.status === "active" || doc.status === "indexing",
	).length;

	return (
		<div className="flex flex-col gap-4">
			<UploadDropzone docCount={activeDocCount} maxDocs={maxDocs} onUpload={onUpload} />

			{activeIngests.map((job) => (
				<IngestProgressCard
					key={job.workflowId}
					workflowId={job.workflowId}
					filename={job.filename}
					onComplete={() => onIngestComplete(job.workflowId)}
				/>
			))}

			{documents.length === 0 ? (
				<EmptyState
					icon={<FileText size={20} weight="regular" aria-hidden="true" />}
					title={m.kb_doc_empty()}
				/>
			) : (
				<div
					className="overflow-x-auto rounded-[10px] border"
					style={{
						backgroundColor: "var(--bg-surface)",
						borderColor: "var(--border-hairline)",
					}}
				>
					<table className="w-full min-w-[680px] border-collapse text-left text-[13.5px]">
						<thead>
							<tr
								className="border-b text-[12px]"
								style={{
									borderColor: "var(--border-hairline)",
									backgroundColor: "var(--bg-rail)",
									color: "var(--ink-muted)",
								}}
							>
								<th className="px-3.5 py-2.5 font-medium">{m.kb_doc_col_title()}</th>
								<th className="px-3.5 py-2.5 font-medium">{m.kb_doc_col_status()}</th>
								<th className="px-3.5 py-2.5 font-medium">{m.kb_doc_col_chunks()}</th>
								<th className="px-3.5 py-2.5 font-medium">{m.kb_doc_col_updated()}</th>
								<th className="px-3.5 py-2.5 text-right font-medium">{m.kb_doc_col_actions()}</th>
							</tr>
						</thead>
						<tbody>
							{documents.map((doc) => {
								const badge = statusBadge(doc.status);
								return (
									<tr
										key={doc.id}
										className="border-b transition-[background-color] duration-150 last:border-b-0 hover:bg-[var(--bg-surface-hover)]"
										style={{ borderColor: "var(--border-hairline)" }}
									>
										<td className="max-w-[300px] px-3.5 py-2.5">
											<button
												type="button"
												onClick={() => onInspect(doc.id)}
												className="block max-w-full cursor-pointer truncate rounded-[4px] border-0 bg-transparent p-0 text-left font-medium hover:underline"
												style={{ color: "var(--ink-primary)" }}
											>
												{doc.title}
											</button>
											<span
												className="block truncate font-mono text-[12px]"
												style={{ color: "var(--ink-muted)" }}
											>
												{doc.filename}
											</span>
										</td>
										<td className="px-3.5 py-2.5">
											<Badge tone={badge.tone}>{badge.label}</Badge>
										</td>
										<td
											className="px-3.5 py-2.5 font-mono text-[12.5px] tabular-nums"
											style={{ color: "var(--ink-secondary)" }}
										>
											{m.kb_doc_chunks_count({ count: doc.chunkCount })}
										</td>
										<td
											className="px-3.5 py-2.5 font-mono text-[12px] tabular-nums"
											style={{ color: "var(--ink-secondary)" }}
										>
											{formatDate(doc.updatedAt, locale)}
										</td>
										<td className="px-3.5 py-2.5">
											<div className="flex items-center justify-end gap-1">
												<a
													href={`/api/kb/documents/${encodeURIComponent(doc.id)}/file`}
													aria-label={`${m.kb_doc_download()}: ${doc.filename}`}
													title={m.kb_doc_download()}
													className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] transition-[background-color] duration-150 hover:bg-[var(--bg-surface-active)]"
													style={{ color: "var(--ink-secondary)" }}
												>
													<DownloadSimple size={14} weight="regular" aria-hidden="true" />
												</a>
												<button
													type="button"
													aria-label={`${m.common_delete()}: ${doc.title}`}
													onClick={() => void onDelete(doc)}
													className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] transition-[background-color,color] duration-150 hover:bg-[var(--status-danger-soft)] hover:text-[var(--status-danger)]"
													style={{ color: "var(--ink-secondary)" }}
												>
													<Trash size={14} weight="regular" aria-hidden="true" />
												</button>
											</div>
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				</div>
			)}
		</div>
	);
}
