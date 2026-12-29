import {
	getToolApproval,
	getToolCallId,
	getToolInput,
	getToolOutput,
	getToolPartState,
} from "@cloudflare/ai-chat/react";
import { SPEC_DATA_PART_TYPE, type Spec } from "@json-render/core";
import { type DataPart, useJsonRenderMessage } from "@json-render/react";
import { CircleNotch, FileText } from "@phosphor-icons/react";
import {
	getToolOrDynamicToolName,
	isReasoningUIPart,
	isTextUIPart,
	isToolUIPart,
	type UIMessage,
} from "ai";
import { useEffect, useRef } from "react";
import type {
	HitlApprovalPayload,
	KbDocument,
	KbMemory,
	MemberWorkload,
	TaskWithDerived,
	User,
} from "../../../shared/types";
import * as m from "../../paraglide/messages.js";
import { ActivityTracePill, type TraceItem, traceLabelForTool } from "./ActivityTracePill";
import { ChatMarkdown } from "./ChatMarkdown";
import { BulkApprovalBar, type PendingApprovalItem } from "./cards/BulkApprovalBar";
import { ConflictMemoryCard } from "./cards/ConflictMemoryCard";
import { DestructiveImpactCard } from "./cards/DestructiveImpactCard";
import { KnowledgeIngestCard } from "./cards/KnowledgeIngestCard";
import { PlanPreviewCard } from "./cards/PlanPreviewCard";
import { SchedulePreviewCard } from "./cards/SchedulePreviewCard";
import { TeamWorkloadCard } from "./cards/TeamWorkloadCard";
import { UndoReceiptBar } from "./cards/UndoReceiptBar";
import { type WebSourceItem, WebSourcesCard } from "./cards/WebSourcesCard";
import { ExecutiveSpecSurface } from "./genui/ExecutiveUiRegistry";

export interface LiveStatusState {
	code: string;
	params?: Record<string, string | number>;
}

export interface MessageListProps {
	messages: readonly UIMessage[];
	isStreaming: boolean;
	liveStatus: LiveStatusState | null;
	tasks: readonly TaskWithDerived[];
	users: readonly User[];
	memories: readonly KbMemory[];
	documents: readonly KbDocument[];
	onApproveTool: (approvalId: string, approved: boolean) => void;
	onApproveToolsBatch?: (approvalIds: readonly string[], approved: boolean) => void;
	onUndoAudit: (auditId: string, scope: "workspace" | "kb") => Promise<boolean>;
	onResolveConflict: (
		id: string,
		resolution: "replace_old" | "keep_both" | "cancel",
	) => Promise<boolean>;
	onInspectTask: (taskId: string) => void;
	onInspectMember: (userId: string) => void;
	onOpenKnowledge: () => void;
	onOpenAutomations?: () => void;
	onIngestComplete: () => void;
}

function asRecord(val: unknown): Record<string, unknown> {
	return val && typeof val === "object" ? (val as Record<string, unknown>) : {};
}

function isRenderableSpec(val: unknown): val is Spec {
	if (!val || typeof val !== "object") return false;
	const candidate = val as { root?: unknown; elements?: unknown };
	return (
		typeof candidate.root === "string" &&
		candidate.elements !== null &&
		typeof candidate.elements === "object"
	);
}

function parseApprovalPayload(reason: unknown): HitlApprovalPayload | null {
	if (typeof reason !== "string" || !reason.trim()) return null;
	try {
		const parsed = JSON.parse(reason) as Partial<HitlApprovalPayload>;
		if (parsed && (parsed.tier === 2 || parsed.tier === 3) && typeof parsed.code === "string") {
			return {
				tier: parsed.tier,
				code: parsed.code,
				params: parsed.params ?? {},
				preview: parsed.preview,
			};
		}
		return null;
	} catch {
		return null;
	}
}

function mapLiveStatus(status: LiveStatusState): string {
	switch (status.code) {
		case "trace_thinking":
			return m.chat_trace_thinking();
		case "trace_synthesizing":
			return m.chat_trace_synthesizing();
		case "trace_tool": {
			const toolName = status.params?.tool;
			if (typeof toolName === "string" && toolName.trim()) {
				return traceLabelForTool(toolName);
			}
			return m.chat_steps_running();
		}
		default:
			return m.chat_steps_running();
	}
}

const ATTACHMENT_MARKER_LINE_RE =
	/^\[Attachment:\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*(\d+)\s*bytes\s*\|\s*r2Key:\s*([^\]]+?)\s*\]$/;

function splitUserTextAndAttachments(raw: string): {
	text: string;
	attachments: Array<{ filename: string; r2Key: string }>;
} {
	const lines = raw.split(/\r?\n/);
	const attachments: Array<{ filename: string; r2Key: string }> = [];
	const proseLines: string[] = [];
	for (const line of lines) {
		const match = line.trim().match(ATTACHMENT_MARKER_LINE_RE);
		if (match) {
			attachments.push({ filename: match[1] ?? "attachment", r2Key: match[4] ?? "" });
		} else {
			proseLines.push(line);
		}
	}
	return { text: proseLines.join("\n").trim(), attachments };
}

interface AssistantMessageRowProps {
	msg: UIMessage;
	isStreaming: boolean;
	isLastAssistant: boolean;
	tasks: readonly TaskWithDerived[];
	users: readonly User[];
	memories: readonly KbMemory[];
	documents: readonly KbDocument[];
	onApproveTool: (approvalId: string, approved: boolean) => void;
	onApproveToolsBatch?: (approvalIds: readonly string[], approved: boolean) => void;
	onUndoAudit: (auditId: string, scope: "workspace" | "kb") => Promise<boolean>;
	onResolveConflict: (
		id: string,
		resolution: "replace_old" | "keep_both" | "cancel",
	) => Promise<boolean>;
	onInspectTask: (taskId: string) => void;
	onInspectMember: (userId: string) => void;
	onOpenKnowledge: () => void;
	onOpenAutomations?: () => void;
	onIngestComplete: () => void;
}

function AssistantMessageRow({
	msg,
	isStreaming,
	isLastAssistant,
	tasks,
	users,
	memories,
	documents,
	onApproveTool,
	onApproveToolsBatch,
	onUndoAudit,
	onResolveConflict,
	onInspectTask,
	onInspectMember,
	onOpenKnowledge,
	onOpenAutomations = () => {},
	onIngestComplete,
}: AssistantMessageRowProps) {
	const { spec, hasSpec } = useJsonRenderMessage(msg.parts as DataPart[]);
	const firstSpecIndex = msg.parts.findIndex((p) => p.type === SPEC_DATA_PART_TYPE);
	const hasRenderUiSpec = msg.parts.some((p) => {
		if (!isToolUIPart(p)) return false;
		if (getToolOrDynamicToolName(p) !== "render_ui") return false;
		if (getToolPartState(p) !== "complete") return false;
		return isRenderableSpec(asRecord(getToolOutput(p)).spec);
	});
	const hasVisualBrief = hasSpec || hasRenderUiSpec;

	const pendingTier2: PendingApprovalItem[] = [];
	const pendingTier3: PendingApprovalItem[] = [];
	let lastPendingTier2PartIndex = -1;
	let lastPendingTier3PartIndex = -1;
	for (let partIndex = 0; partIndex < msg.parts.length; partIndex += 1) {
		const part = msg.parts[partIndex];
		if (!part || !isToolUIPart(part)) continue;
		if (getToolPartState(part) !== "waiting-approval") continue;
		const approval = getToolApproval(part);
		if (!approval) continue;
		const toolName = getToolOrDynamicToolName(part);
		const toolCallId = getToolCallId(part);
		const rawInput = asRecord(getToolInput(part));
		const approvalReason =
			part &&
			typeof part === "object" &&
			"approval" in part &&
			part.approval &&
			typeof part.approval === "object" &&
			"reason" in part.approval
				? (part.approval as { reason?: unknown }).reason
				: undefined;
		const payload = parseApprovalPayload(approvalReason);
		const isTier3 =
			payload?.tier === 3 ||
			toolName === "workspace_bulk_remove_members" ||
			(toolName === "workspace_manage_member" && rawInput.action === "remove") ||
			(toolName === "kb_delete_item" && rawInput.itemType === "document");
		const entry: PendingApprovalItem = {
			approvalId: approval.id,
			toolCallId,
			toolName,
			tier: isTier3 ? 3 : 2,
			payload,
			rawInput,
		};
		if (isTier3) {
			pendingTier3.push(entry);
			lastPendingTier3PartIndex = partIndex;
		} else {
			pendingTier2.push(entry);
			lastPendingTier2PartIndex = partIndex;
		}
	}

	const handleBatchRespond = (approvalIds: readonly string[], approved: boolean) => {
		if (onApproveToolsBatch) {
			onApproveToolsBatch(approvalIds, approved);
			return;
		}
		for (const id of new Set(approvalIds)) {
			onApproveTool(id, approved);
		}
	};

	const traceItems: TraceItem[] = [];
	const bodyBlocks: React.ReactNode[] = [];
	let textOrdinal = 0;
	let reasonOrdinal = 0;

	for (let partIndex = 0; partIndex < msg.parts.length; partIndex += 1) {
		const part = msg.parts[partIndex];
		if (!part) continue;

		if (part.type === SPEC_DATA_PART_TYPE) {
			if (partIndex === firstSpecIndex && hasSpec && spec) {
				bodyBlocks.push(
					<ExecutiveSpecSurface
						key={`${msg.id}-spec`}
						spec={spec}
						loading={isStreaming && isLastAssistant}
						onInspectTask={onInspectTask}
						onInspectMember={onInspectMember}
					/>,
				);
			}
			continue;
		}

		if (isReasoningUIPart(part)) {
			reasonOrdinal += 1;
			traceItems.push({
				id: `${msg.id}-reason-${reasonOrdinal}`,
				toolName: "__reasoning__",
				state: part.state === "streaming" ? "streaming" : "complete",
				reasoningText: part.text,
			});
			continue;
		}

		if (isTextUIPart(part)) {
			if (!part.text.trim()) continue;
			textOrdinal += 1;
			const isPartStreaming =
				isStreaming && isLastAssistant && (part.state === "streaming" || part.state === undefined);
			bodyBlocks.push(
				<ChatMarkdown
					key={`${msg.id}-txt-${textOrdinal}`}
					content={part.text}
					isStreaming={isPartStreaming}
				/>,
			);
			continue;
		}

		if (isToolUIPart(part)) {
			const toolName = getToolOrDynamicToolName(part);
			const toolCallId = getToolCallId(part);
			const state = getToolPartState(part);
			const rawInput = asRecord(getToolInput(part));
			const rawOutput = asRecord(getToolOutput(part));
			const approval = getToolApproval(part);
			const approvalReason =
				part &&
				typeof part === "object" &&
				"approval" in part &&
				part.approval &&
				typeof part.approval === "object" &&
				"reason" in part.approval
					? (part.approval as { reason?: unknown }).reason
					: undefined;
			const payload = parseApprovalPayload(approvalReason);

			traceItems.push({
				id: `${msg.id}-tool-${toolCallId}`,
				toolName,
				state,
			});

			const isScheduleTool = toolName === "schedule_create" || toolName === "schedule_manage";
			if (isScheduleTool) {
				const approvalState =
					state === "waiting-approval"
						? "waiting"
						: state === "approved"
							? "approved"
							: state === "denied"
								? "denied"
								: state === "error"
									? "error"
									: "done";

				if (approval && (state === "waiting-approval" || state === "approved")) {
					bodyBlocks.push(
						<SchedulePreviewCard
							key={`${msg.id}-sched-${toolCallId}`}
							mode="pending"
							toolName={toolName}
							payload={payload}
							rawInput={rawInput}
							approvalState={approvalState}
							onRespond={(approved) => onApproveTool(approval.id, approved)}
						/>,
					);
					if (partIndex === lastPendingTier2PartIndex && pendingTier2.length >= 2) {
						const tier2Key = pendingTier2.map((it) => it.approvalId).join("|");
						bodyBlocks.push(
							<BulkApprovalBar
								key={`${msg.id}-bulk-bar-t2-${tier2Key}`}
								tier={2}
								items={pendingTier2}
								onRespondAll={handleBatchRespond}
							/>,
						);
					}
				} else if (state === "complete" || state === "denied" || state === "error") {
					bodyBlocks.push(
						<SchedulePreviewCard
							key={`${msg.id}-sched-done-${toolCallId}`}
							mode="settled"
							toolName={toolName}
							payload={payload}
							rawInput={rawInput}
							rawOutput={rawOutput}
							approvalState={approvalState}
							onOpenAutomations={onOpenAutomations}
						/>,
					);
				}
				continue;
			}

			// Tier 2 / Tier 3 HITL cards when approval is requested or settled
			if (
				approval &&
				(state === "waiting-approval" ||
					state === "approved" ||
					state === "denied" ||
					state === "error" ||
					(state === "complete" &&
						(toolName === "workspace_bulk_reassign" ||
							toolName === "workspace_bulk_update_tasks" ||
							toolName === "workspace_bulk_create_tasks" ||
							toolName === "workspace_bulk_create_members" ||
							toolName === "workspace_bulk_remove_members" ||
							(toolName === "workspace_manage_member" && rawInput.action === "remove") ||
							(toolName === "kb_delete_item" && rawInput.itemType === "document"))))
			) {
				const isTier3 =
					payload?.tier === 3 ||
					toolName === "workspace_bulk_remove_members" ||
					(toolName === "workspace_manage_member" && rawInput.action === "remove") ||
					(toolName === "kb_delete_item" && rawInput.itemType === "document");
				const approvalState =
					state === "waiting-approval"
						? "waiting"
						: state === "approved"
							? "approved"
							: state === "denied"
								? "denied"
								: state === "error"
									? "error"
									: "done";

				if (isTier3) {
					bodyBlocks.push(
						<DestructiveImpactCard
							key={`${msg.id}-hitl-${toolCallId}`}
							toolName={toolName}
							payload={payload}
							rawInput={rawInput}
							users={users}
							approvalState={approvalState}
							onRespond={(approved) => onApproveTool(approval.id, approved)}
						/>,
					);
					if (partIndex === lastPendingTier3PartIndex && pendingTier3.length >= 2) {
						const tier3Key = pendingTier3.map((it) => it.approvalId).join("|");
						bodyBlocks.push(
							<BulkApprovalBar
								key={`${msg.id}-bulk-bar-t3-${tier3Key}`}
								tier={3}
								items={pendingTier3}
								onRespondAll={handleBatchRespond}
							/>,
						);
					}
				} else {
					bodyBlocks.push(
						<PlanPreviewCard
							key={`${msg.id}-hitl-${toolCallId}`}
							toolName={toolName}
							payload={payload}
							rawInput={rawInput}
							tasks={tasks}
							users={users}
							approvalState={approvalState}
							onRespond={(approved) => onApproveTool(approval.id, approved)}
						/>,
					);
					if (partIndex === lastPendingTier2PartIndex && pendingTier2.length >= 2) {
						const tier2Key = pendingTier2.map((it) => it.approvalId).join("|");
						bodyBlocks.push(
							<BulkApprovalBar
								key={`${msg.id}-bulk-bar-t2-${tier2Key}`}
								tier={2}
								items={pendingTier2}
								onRespondAll={handleBatchRespond}
							/>,
						);
					}
				}
			}

			if (state !== "complete") continue;

			// Level-1 Static GenUI output cards (workspace_search is intentionally silent in ActivityTracePill)
			if (toolName === "workspace_get_member_workload") {
				if (!hasVisualBrief) {
					const members = Array.isArray(rawOutput.members)
						? (rawOutput.members as Array<MemberWorkload & { user: User }>)
						: [];
					if (members.length > 0) {
						bodyBlocks.push(
							<TeamWorkloadCard
								key={`${msg.id}-wl-${toolCallId}`}
								members={members}
								onInspectMember={onInspectMember}
							/>,
						);
					}
				}
			} else if (toolName === "workspace_upsert_task") {
				const task = rawOutput.task as TaskWithDerived | undefined;
				const auditId = typeof rawOutput.auditId === "string" ? rawOutput.auditId : undefined;
				const op = rawOutput.operation === "created" ? "created" : "updated";
				if (task) {
					bodyBlocks.push(
						<UndoReceiptBar
							key={`${msg.id}-upsert-${toolCallId}`}
							summary={
								op === "created"
									? m.chat_card_task_created({ key: task.key })
									: m.chat_card_task_updated({ key: task.key })
							}
							auditId={auditId}
							undoScope="workspace"
							onUndo={onUndoAudit}
							onInspect={() => onInspectTask(task.id)}
						/>,
					);
				}
			} else if (toolName === "workspace_manage_member") {
				const user = rawOutput.user as User | undefined;
				const auditId = typeof rawOutput.auditId === "string" ? rawOutput.auditId : undefined;
				const action = String(rawOutput.action ?? "update");
				const reversible = rawOutput.reversible !== false;
				if (user) {
					const summary =
						action === "create"
							? m.chat_card_member_created({ name: user.name })
							: action === "remove"
								? m.chat_card_member_removed({ name: user.name })
								: m.chat_card_member_updated({ name: user.name });
					bodyBlocks.push(
						<UndoReceiptBar
							key={`${msg.id}-mem-${toolCallId}`}
							summary={summary}
							auditId={reversible ? auditId : undefined}
							undoScope="workspace"
							onUndo={reversible ? onUndoAudit : undefined}
							onInspect={action === "remove" ? undefined : () => onInspectMember(user.id)}
						/>,
					);
				}
			} else if (toolName === "workspace_bulk_reassign") {
				const count = Number(rawOutput.movedCount ?? 0);
				bodyBlocks.push(
					<UndoReceiptBar
						key={`${msg.id}-bulk-${toolCallId}`}
						summary={m.chat_card_bulk_done({ count })}
					/>,
				);
			} else if (toolName === "workspace_bulk_update_tasks") {
				const count = Number(rawOutput.updatedCount ?? 0);
				bodyBlocks.push(
					<UndoReceiptBar
						key={`${msg.id}-bulku-${toolCallId}`}
						summary={m.chat_card_bulk_update_done({ count })}
					/>,
				);
			} else if (toolName === "workspace_bulk_create_tasks") {
				const count = Number(rawOutput.createdCount ?? 0);
				bodyBlocks.push(
					<UndoReceiptBar
						key={`${msg.id}-bulkc-${toolCallId}`}
						summary={m.chat_card_bulk_create_done({ count })}
					/>,
				);
			} else if (toolName === "workspace_bulk_create_members") {
				const count = Number(rawOutput.createdCount ?? 0);
				bodyBlocks.push(
					<UndoReceiptBar
						key={`${msg.id}-bulkcm-${toolCallId}`}
						summary={m.chat_card_bulk_create_members_done({ count })}
					/>,
				);
			} else if (toolName === "workspace_bulk_remove_members") {
				const count = Number(rawOutput.removedCount ?? 0);
				bodyBlocks.push(
					<UndoReceiptBar
						key={`${msg.id}-bulkrm-${toolCallId}`}
						summary={m.chat_card_bulk_remove_members_done({ count })}
					/>,
				);
			} else if (toolName === "kb_save_memory") {
				const outcome = String(rawOutput.outcome ?? "ADD");
				const mem = rawOutput.memory as KbMemory | undefined;
				const auditId = typeof rawOutput.auditId === "string" ? rawOutput.auditId : undefined;
				if (outcome === "CONFLICT" && mem) {
					const liveMem = memories.find((item) => item.id === mem.id) ?? mem;
					const existing = liveMem.conflictWithId
						? memories.find((item) => item.id === liveMem.conflictWithId)
						: undefined;
					bodyBlocks.push(
						<ConflictMemoryCard
							key={`${msg.id}-conf-${toolCallId}`}
							memory={liveMem}
							existingMemory={existing}
							onResolve={onResolveConflict}
						/>,
					);
				} else {
					bodyBlocks.push(
						<UndoReceiptBar
							key={`${msg.id}-kbm-${toolCallId}`}
							summary={outcome === "NOOP" ? m.chat_card_memory_noop() : m.chat_card_memory_saved()}
							auditId={outcome === "NOOP" ? undefined : auditId}
							undoScope="kb"
							onUndo={onUndoAudit}
							onInspect={onOpenKnowledge}
							inspectLabel={m.chat_card_open_kb()}
						/>,
					);
				}
			} else if (toolName === "kb_delete_item") {
				const itemType = String(rawOutput.itemType ?? "memory");
				const auditId = typeof rawOutput.auditId === "string" ? rawOutput.auditId : undefined;
				bodyBlocks.push(
					<UndoReceiptBar
						key={`${msg.id}-kbd-${toolCallId}`}
						summary={
							itemType === "document" ? m.chat_card_doc_deleted() : m.chat_card_memory_deleted()
						}
						auditId={auditId}
						undoScope="kb"
						onUndo={onUndoAudit}
					/>,
				);
			} else if (toolName === "kb_ingest_attachment") {
				const doc = rawOutput.document as KbDocument | undefined;
				const wfId = typeof rawOutput.workflowId === "string" ? rawOutput.workflowId : undefined;
				const duplicate = rawOutput.duplicate === true;
				const liveDoc = doc ? documents.find((d) => d.id === doc.id) : undefined;
				bodyBlocks.push(
					<KnowledgeIngestCard
						key={`${msg.id}-kbi-${toolCallId}`}
						workflowId={wfId}
						filename={doc?.filename ?? String(rawInput.filename ?? "")}
						duplicate={duplicate}
						docStatus={liveDoc?.status}
						onComplete={onIngestComplete}
						onOpenKnowledge={onOpenKnowledge}
					/>,
				);
			} else if (toolName === "render_ui") {
				if (isRenderableSpec(rawOutput.spec)) {
					bodyBlocks.push(
						<ExecutiveSpecSurface
							key={`${msg.id}-ui-${toolCallId}`}
							spec={rawOutput.spec}
							loading={false}
							onInspectTask={onInspectTask}
							onInspectMember={onInspectMember}
						/>,
					);
				}
			} else if (toolName === "web_search") {
				const unavailable = rawOutput.unavailable === true;
				const reasonCode =
					typeof rawOutput.reasonCode === "string" ? rawOutput.reasonCode : undefined;
				const sources = Array.isArray(rawOutput.sources)
					? (rawOutput.sources as WebSourceItem[])
					: [];
				bodyBlocks.push(
					<WebSourcesCard
						key={`${msg.id}-web-${toolCallId}`}
						unavailable={unavailable}
						reasonCode={reasonCode}
						sources={sources}
					/>,
				);
			}
		}
	}

	return (
		<div className="flex flex-col gap-2.5">
			{traceItems.length > 0 && (
				<ActivityTracePill items={traceItems} isLive={isStreaming && isLastAssistant} />
			)}
			{bodyBlocks}
		</div>
	);
}

export function MessageList({
	messages,
	isStreaming,
	liveStatus,
	tasks,
	users,
	memories,
	documents,
	onApproveTool,
	onApproveToolsBatch,
	onUndoAudit,
	onResolveConflict,
	onInspectTask,
	onInspectMember,
	onOpenKnowledge,
	onOpenAutomations,
	onIngestComplete,
}: MessageListProps) {
	const endRef = useRef<HTMLDivElement | null>(null);
	const messageCount = messages.length;

	useEffect(() => {
		if (messageCount === 0 && !isStreaming) return;
		endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
	}, [messageCount, isStreaming]);

	return (
		<div className="flex flex-col gap-5 py-2">
			{messages.map((msg, msgIndex) => {
				const isUser = msg.role === "user";
				const isLastAssistant = !isUser && msgIndex === messages.length - 1;

				if (isUser) {
					const rawText = msg.parts
						.filter(isTextUIPart)
						.map((p) => p.text)
						.join("\n");
					const { text, attachments } = splitUserTextAndAttachments(rawText);
					return (
						<div key={msg.id} className="flex justify-end">
							<div
								className="flex max-w-[85%] flex-col gap-2 rounded-[12px] border px-4 py-2.5 text-[14px] leading-relaxed"
								style={{
									backgroundColor: "var(--bg-surface)",
									borderColor: "var(--border-hairline)",
									color: "var(--ink-primary)",
								}}
							>
								{text && <p className="whitespace-pre-wrap break-words">{text}</p>}
								{attachments.length > 0 && (
									<div className="flex flex-wrap gap-1.5">
										{attachments.map((att) => (
											<span
												key={att.r2Key || att.filename}
												className="inline-flex max-w-[220px] items-center gap-1.5 rounded-[6px] border px-2 py-0.5 text-[12px]"
												style={{
													backgroundColor: "var(--bg-canvas)",
													borderColor: "var(--border-hairline)",
													color: "var(--ink-secondary)",
												}}
											>
												<FileText size={13} weight="regular" aria-hidden="true" />
												<span className="truncate">{att.filename}</span>
											</span>
										))}
									</div>
								)}
							</div>
						</div>
					);
				}

				return (
					<AssistantMessageRow
						key={msg.id}
						msg={msg}
						isStreaming={isStreaming}
						isLastAssistant={isLastAssistant}
						tasks={tasks}
						users={users}
						memories={memories}
						documents={documents}
						onApproveTool={onApproveTool}
						onApproveToolsBatch={onApproveToolsBatch}
						onUndoAudit={onUndoAudit}
						onResolveConflict={onResolveConflict}
						onInspectTask={onInspectTask}
						onInspectMember={onInspectMember}
						onOpenKnowledge={onOpenKnowledge}
						onOpenAutomations={onOpenAutomations}
						onIngestComplete={onIngestComplete}
					/>
				);
			})}

			{isStreaming && liveStatus && (
				<div
					aria-live="polite"
					className="inline-flex w-fit items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px]"
					style={{
						backgroundColor: "var(--bg-surface)",
						borderColor: "var(--border-hairline)",
						color: "var(--ink-secondary)",
					}}
				>
					<CircleNotch
						size={13}
						weight="regular"
						aria-hidden="true"
						className="animate-spin"
						style={{ color: "var(--accent-primary)" }}
					/>
					<span>{mapLiveStatus(liveStatus)}</span>
				</div>
			)}

			<div ref={endRef} />
		</div>
	);
}
