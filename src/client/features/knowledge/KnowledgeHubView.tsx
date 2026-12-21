import { Brain, FileText, MagnifyingGlass, WarningCircle } from "@phosphor-icons/react";
import { type FormEvent, useState } from "react";
import { MAX_WORKSPACE_KB_DOCS, MAX_WORKSPACE_KB_MEMORIES } from "../../../shared/constants";
import type { KbDocument, KbMemory, KbMemoryKind, KbSearchResult } from "../../../shared/types";
import { Badge, Button, EmptyState, Input, Tabs } from "../../components/ui";
import { searchKb } from "../../lib/api";
import * as m from "../../paraglide/messages.js";
import { useShell } from "../../providers/ShellProvider";
import { DocumentsTab } from "./DocumentsTab";
import { MemoriesTab, memoryKindLabel } from "./MemoriesTab";

export interface KnowledgeHubViewProps {
	pluginEnabled: boolean;
	documents: readonly KbDocument[];
	memories: readonly KbMemory[];
	activeIngests: ReadonlyArray<{ workflowId: string; filename: string }>;
	maxDocs?: number;
	maxMemories?: number;
	onUploadDocument: (file: File) => Promise<void>;
	onIngestComplete: (workflowId: string) => void;
	onDeleteDocument: (doc: KbDocument) => Promise<void>;
	onAddMemory: (payload: { kind: KbMemoryKind; content: string }) => Promise<boolean>;
	onResolveConflict: (
		id: string,
		resolution: "replace_old" | "keep_both" | "cancel",
	) => Promise<void>;
	onDeleteMemory: (memory: KbMemory) => Promise<void>;
}

export function KnowledgeHubView({
	pluginEnabled,
	documents,
	memories,
	activeIngests,
	maxDocs = MAX_WORKSPACE_KB_DOCS,
	maxMemories = MAX_WORKSPACE_KB_MEMORIES,
	onUploadDocument,
	onIngestComplete,
	onDeleteDocument,
	onAddMemory,
	onResolveConflict,
	onDeleteMemory,
}: KnowledgeHubViewProps) {
	const { setSurface, openSidePane, pushToast } = useShell();
	const [tab, setTab] = useState<"documents" | "memories">("documents");
	const [query, setQuery] = useState("");
	const [searching, setSearching] = useState(false);
	const [results, setResults] = useState<KbSearchResult | null>(null);

	if (!pluginEnabled) {
		return (
			<div className="mx-auto flex w-full max-w-[720px] flex-col px-4 pt-16 pb-10 sm:px-6">
				<EmptyState
					icon={<WarningCircle size={20} weight="regular" aria-hidden="true" />}
					title={m.kb_disabled_title()}
					description={m.kb_disabled_body()}
					action={
						<Button variant="primary" onClick={() => setSurface("marketplace")}>
							{m.common_enable_in_marketplace()}
						</Button>
					}
				/>
			</div>
		);
	}

	const handleSearch = async (e: FormEvent) => {
		e.preventDefault();
		if (!query.trim()) return;
		setSearching(true);
		try {
			const res = await searchKb(query.trim());
			setResults(res);
		} catch {
			pushToast({ message: m.kb_error_generic(), tone: "danger" });
		} finally {
			setSearching(false);
		}
	};

	const conflictCount = memories.filter((x) => x.status === "pending_conflict").length;

	return (
		<div className="mx-auto flex w-full max-w-[1280px] flex-col gap-5 px-4 pt-14 pb-10 sm:px-6 md:pt-8">
			<header className="flex flex-wrap items-start justify-between gap-4">
				<div>
					<h1
						className="text-[20px] font-medium tracking-[-0.02em]"
						style={{ color: "var(--ink-primary)" }}
					>
						{m.kb_placeholder_title()}
					</h1>
					<p className="text-[14px]" style={{ color: "var(--ink-secondary)" }}>
						{m.kb_subtitle()}
					</p>
				</div>
				{conflictCount > 0 && (
					<Badge tone="warn" mono>
						{m.kb_mem_status_pending_conflict()}: {conflictCount}
					</Badge>
				)}
			</header>

			{/* Hybrid Search Bar */}
			<form onSubmit={(e) => void handleSearch(e)} className="flex flex-wrap gap-2">
				<div className="min-w-[240px] flex-1">
					<Input
						type="search"
						aria-label={m.kb_search_placeholder()}
						placeholder={m.kb_search_placeholder()}
						value={query}
						onChange={(e) => setQuery(e.target.value)}
					/>
				</div>
				<Button variant="secondary" type="submit" disabled={searching || !query.trim()}>
					<MagnifyingGlass size={15} weight="regular" aria-hidden="true" />
					{m.kb_search_button()}
				</Button>
				{results && (
					<Button variant="ghost" onClick={() => setResults(null)}>
						{m.kb_search_clear()}
					</Button>
				)}
			</form>

			{results && (
				<section
					className="flex flex-col gap-2.5 rounded-[10px] border p-4"
					style={{
						backgroundColor: "var(--bg-surface)",
						borderColor: "var(--border-hairline)",
					}}
				>
					<h2 className="text-[13.5px] font-medium" style={{ color: "var(--ink-primary)" }}>
						{m.kb_search_results_title()}
					</h2>
					{results.docs.length === 0 && results.memories.length === 0 ? (
						<p className="text-[13px]" style={{ color: "var(--ink-muted)" }}>
							{m.kb_search_empty()}
						</p>
					) : (
						<div className="flex flex-col gap-2">
							{results.docs.map((d) => (
								<button
									key={d.chunkId}
									type="button"
									onClick={() => openSidePane({ kind: "kb-doc", documentId: d.documentId })}
									className="flex w-full cursor-pointer flex-col gap-1 rounded-[8px] border p-3 text-left transition-[background-color] duration-150 hover:bg-[var(--bg-surface-hover)]"
									style={{
										backgroundColor: "var(--bg-canvas)",
										borderColor: "var(--border-hairline)",
									}}
								>
									<div className="flex items-center justify-between gap-2">
										<span
											className="truncate text-[13px] font-medium"
											style={{ color: "var(--ink-primary)" }}
										>
											{d.title}
											{d.heading ? ` · ${d.heading}` : ""}
										</span>
										<Badge tone="accent" mono>
											{d.score.toFixed(3)}
										</Badge>
									</div>
									<p
										className="line-clamp-2 text-[12.5px]"
										style={{ color: "var(--ink-secondary)" }}
									>
										{d.content}
									</p>
								</button>
							))}
							{results.memories.map((mem) => (
								<button
									key={mem.id}
									type="button"
									onClick={() => openSidePane({ kind: "kb-memory", memoryId: mem.id })}
									className="flex w-full cursor-pointer flex-col gap-1 rounded-[8px] border p-3 text-left transition-[background-color] duration-150 hover:bg-[var(--bg-surface-hover)]"
									style={{
										backgroundColor: "var(--bg-canvas)",
										borderColor: "var(--border-hairline)",
									}}
								>
									<div className="flex items-center justify-between gap-2">
										<Badge tone="safe">{memoryKindLabel(mem.kind)}</Badge>
										<Badge tone="neutral" mono>
											{mem.score.toFixed(3)}
										</Badge>
									</div>
									<p className="line-clamp-2 text-[12.5px]" style={{ color: "var(--ink-primary)" }}>
										{mem.content}
									</p>
								</button>
							))}
						</div>
					)}
				</section>
			)}

			<Tabs
				ariaLabel={m.kb_placeholder_title()}
				value={tab}
				onChange={setTab}
				items={[
					{
						id: "documents",
						label: m.kb_tab_documents(),
						count: documents.length,
						icon: <FileText size={15} weight="regular" aria-hidden="true" />,
					},
					{
						id: "memories",
						label: m.kb_tab_memories(),
						count: memories.length,
						icon: <Brain size={15} weight="regular" aria-hidden="true" />,
					},
				]}
			/>

			{tab === "documents" ? (
				<DocumentsTab
					documents={documents}
					activeIngests={activeIngests}
					maxDocs={maxDocs}
					onUpload={onUploadDocument}
					onIngestComplete={onIngestComplete}
					onInspect={(documentId) => openSidePane({ kind: "kb-doc", documentId })}
					onDelete={onDeleteDocument}
				/>
			) : (
				<MemoriesTab
					memories={memories}
					maxMemories={maxMemories}
					onAdd={onAddMemory}
					onResolveConflict={onResolveConflict}
					onInspect={(memoryId) => openSidePane({ kind: "kb-memory", memoryId })}
					onDelete={onDeleteMemory}
				/>
			)}
		</div>
	);
}
