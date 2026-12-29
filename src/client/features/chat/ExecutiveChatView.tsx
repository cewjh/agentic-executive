import { getToolCallId, getToolPartState, useAgentChat } from "@cloudflare/ai-chat/react";
import { Broom, Sparkle, WarningCircle } from "@phosphor-icons/react";
import { useAgent } from "agents/react";
import { getToolOrDynamicToolName, isToolUIPart } from "ai";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PluginId } from "../../../shared/constants";
import type {
	ChatLimitNotice,
	ExecutiveAgentState,
	KbDocument,
	KbMemory,
	PrivacyMode,
	ReplyLanguageMode,
	StarterSkill,
	TaskWithDerived,
	User,
	WorkspaceLimits,
	WorkspaceQuota,
} from "../../../shared/types";
import { Badge, Button } from "../../components/ui";
import { ApiError, deleteChatAttachment, uploadChatAttachment } from "../../lib/api";
import * as m from "../../paraglide/messages.js";
import { useLocale } from "../../providers/LocaleProvider";
import { useShell } from "../../providers/ShellProvider";
import type { DraftAttachment } from "./AttachmentTray";
import { Composer } from "./Composer";
import { MessageList } from "./MessageList";
import { SkillStarters } from "./SkillStarters";
import { type ChatThreadMeta, ThreadList } from "./ThreadList";

function threadsStorageKey(workspaceId: string): string {
	return `executive-chat-threads-v2:${workspaceId}`;
}

function activeThreadStorageKey(workspaceId: string): string {
	return `executive-chat-active-thread-v2:${workspaceId}`;
}

function createThreadId(): string {
	return `thread-${crypto.randomUUID().slice(0, 8)}`;
}

function saveThreads(workspaceId: string, threads: readonly ChatThreadMeta[]): void {
	try {
		window.localStorage.setItem(threadsStorageKey(workspaceId), JSON.stringify(threads));
	} catch {
		// ignore quota errors
	}
}

function loadThreads(workspaceId: string): ChatThreadMeta[] {
	try {
		const raw = window.localStorage.getItem(threadsStorageKey(workspaceId));
		if (raw) {
			const parsed = JSON.parse(raw) as ChatThreadMeta[];
			if (Array.isArray(parsed)) {
				const valid = parsed.filter(
					(t) => t && typeof t.id === "string" && t.id.length > 0 && t.id !== "default-thread",
				);
				if (valid.length > 0) {
					return valid;
				}
			}
		}
	} catch {
		// ignore storage errors
	}
	const initial: ChatThreadMeta[] = [
		{ id: createThreadId(), title: m.chat_thread_default_title(), updatedAt: Date.now() },
	];
	saveThreads(workspaceId, initial);
	return initial;
}

function loadActiveThreadId(workspaceId: string, threads: readonly ChatThreadMeta[]): string {
	try {
		const saved = window.localStorage.getItem(activeThreadStorageKey(workspaceId));
		if (saved && threads.some((t) => t.id === saved)) return saved;
	} catch {
		// ignore storage errors
	}
	return threads[0]?.id ?? createThreadId();
}

export interface ExecutiveChatViewProps {
	workspaceId: string;
	initialQuota?: WorkspaceQuota;
	limits: WorkspaceLimits;
	onQuotaUpdate?: (quota: WorkspaceQuota) => void;
	enabledPlugins: ReadonlySet<PluginId>;
	enabledOperationalCount: number;
	tasks: readonly TaskWithDerived[];
	users: readonly User[];
	memories: readonly KbMemory[];
	documents: readonly KbDocument[];
	onRefreshData: () => Promise<void>;
	onRefreshScheduling?: () => Promise<void>;
	onUndoAudit: (auditId: string, scope: "workspace" | "kb") => Promise<boolean>;
	onResolveConflict: (
		id: string,
		resolution: "replace_old" | "keep_both" | "cancel",
	) => Promise<boolean>;
}

interface ChatSessionProps
	extends Omit<ExecutiveChatViewProps, "enabledOperationalCount" | "onQuotaUpdate"> {
	threadId: string;
	isStandalone: boolean;
	quota?: WorkspaceQuota;
	onQuotaChange: (quota: WorkspaceQuota) => void;
	onUserMessageTitle: (text: string) => void;
}

function parseChatLimitNotice(raw: unknown): ChatLimitNotice | null {
	if (!raw || typeof raw !== "object") return null;
	const obj = raw as Record<string, unknown>;
	const code = obj.code;
	if (
		code !== "RATE_LIMITED" &&
		code !== "DAILY_CHAT_QUOTA_EXCEEDED" &&
		code !== "DEMO_CAPACITY_REACHED" &&
		code !== "MESSAGE_TOO_LONG" &&
		code !== "TOO_MANY_ATTACHMENTS" &&
		code !== "TOOL_CALL_FAILED" &&
		code !== "STREAM_INTERRUPTED"
	) {
		return null;
	}
	return {
		code,
		retryAfterSec:
			typeof obj.retryAfterSec === "number" && Number.isFinite(obj.retryAfterSec)
				? Math.max(1, Math.ceil(obj.retryAfterSec))
				: undefined,
		resetAt: typeof obj.resetAt === "string" ? obj.resetAt : undefined,
		used: typeof obj.used === "number" && Number.isFinite(obj.used) ? obj.used : undefined,
		limit: typeof obj.limit === "number" && Number.isFinite(obj.limit) ? obj.limit : undefined,
	};
}

function getBrowserTimeZone(): string {
	try {
		const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
		return typeof tz === "string" && tz.trim().length > 0 ? tz : "UTC";
	} catch {
		return "UTC";
	}
}

function ChatSession({
	workspaceId,
	threadId,
	isStandalone,
	quota,
	limits,
	onQuotaChange,
	enabledPlugins,
	tasks,
	users,
	memories,
	documents,
	onRefreshData,
	onRefreshScheduling,
	onUndoAudit,
	onResolveConflict,
	onUserMessageTitle,
}: ChatSessionProps) {
	const { locale } = useLocale();
	const { openSidePane, setSurface, pushToast, pendingChatDraft, clearPendingChatDraft } =
		useShell();

	const [input, setInput] = useState("");
	const [attachments, setAttachments] = useState<DraftAttachment[]>([]);
	const [replyLanguageMode, setReplyLanguageMode] = useState<ReplyLanguageMode>("auto");
	const [privacyMode, setPrivacyMode] = useState<PrivacyMode>("standard");
	const [limitNotice, setLimitNotice] = useState<ChatLimitNotice | null>(null);
	const [retryRemainingSec, setRetryRemainingSec] = useState<number>(0);
	const [liveStatus, setLiveStatus] = useState<{
		code: string;
		params?: Record<string, string | number>;
	} | null>(null);
	const textareaRef = useRef<HTMLTextAreaElement | null>(null);
	const seenScheduleCompletionsRef = useRef<Set<string>>(new Set());
	const attachmentsCountRef = useRef(0);
	attachmentsCountRef.current = attachments.length;
	const browserTimeZone = getBrowserTimeZone();
	const optionsRef = useRef({ locale, replyLanguageMode, privacyMode, timeZone: browserTimeZone });
	optionsRef.current = { locale, replyLanguageMode, privacyMode, timeZone: browserTimeZone };

	useEffect(() => {
		if (!pendingChatDraft) return;
		setInput(pendingChatDraft.text);
		clearPendingChatDraft();
		textareaRef.current?.focus();
	}, [pendingChatDraft, clearPendingChatDraft]);

	useEffect(() => {
		if (limitNotice?.code !== "RATE_LIMITED" || retryRemainingSec <= 0) return;
		const timer = window.setInterval(() => {
			setRetryRemainingSec((prev) => {
				if (prev <= 1) {
					setLimitNotice((cur) => (cur?.code === "RATE_LIMITED" ? null : cur));
					return 0;
				}
				return prev - 1;
			});
		}, 1000);
		return () => window.clearInterval(timer);
	}, [limitNotice?.code, retryRemainingSec]);

	const agent = useAgent<ExecutiveAgentState>({
		agent: "executive-chat-agent",
		name: `${workspaceId}--${threadId}`,
		onStateUpdate: (nextState) => {
			if (nextState?.replyLanguageMode) {
				setReplyLanguageMode(nextState.replyLanguageMode);
			}
			if (nextState?.privacyMode) {
				setPrivacyMode(nextState.privacyMode);
			}
			if (nextState?.quota) {
				onQuotaChange(nextState.quota);
			}
		},
	});

	const {
		messages,
		sendMessage,
		stop,
		status,
		isStreaming,
		isRecovering,
		error,
		clearError,
		clearHistory,
		addToolApprovalResponse,
	} = useAgentChat({
		agent,
		prepareSendMessagesRequest: ({ body }) => ({
			body: {
				...body,
				locale: optionsRef.current.locale,
				replyLanguageMode: optionsRef.current.replyLanguageMode,
				privacyMode: optionsRef.current.privacyMode,
				timeZone: optionsRef.current.timeZone,
			},
		}),
		onData: (part) => {
			if (part.type === "data-status" && part.data && typeof part.data === "object") {
				const raw = part.data as { code?: unknown; params?: unknown };
				if (typeof raw.code === "string") {
					const params =
						raw.params && typeof raw.params === "object"
							? (raw.params as Record<string, string | number>)
							: undefined;
					setLiveStatus({ code: raw.code, params });
				}
			} else if (part.type === "data-limit") {
				const parsed = parseChatLimitNotice(part.data);
				if (parsed) {
					setLimitNotice(parsed);
					if (parsed.code === "RATE_LIMITED") {
						setRetryRemainingSec(parsed.retryAfterSec ?? 10);
					} else {
						setRetryRemainingSec(0);
					}
				}
			}
		},
		onTurnEnd: () => {
			setLiveStatus(null);
			void onRefreshData().catch(() => {});
		},
	});

	const isBusy = status === "submitted" || status === "streaming" || isStreaming;

	useEffect(() => {
		let hasNewCompletion = false;
		for (const msg of messages) {
			if (msg.role !== "assistant") continue;
			for (const part of msg.parts) {
				if (!isToolUIPart(part)) continue;
				const toolName = getToolOrDynamicToolName(part);
				if (toolName !== "schedule_create" && toolName !== "schedule_manage") continue;
				if (getToolPartState(part) !== "complete") continue;
				const callId = getToolCallId(part);
				if (!seenScheduleCompletionsRef.current.has(callId)) {
					seenScheduleCompletionsRef.current.add(callId);
					hasNewCompletion = true;
				}
			}
		}
		if (hasNewCompletion) {
			void (onRefreshScheduling ? onRefreshScheduling() : onRefreshData()).catch(() => {});
		}
	}, [messages, onRefreshData, onRefreshScheduling]);

	const dailyQuotaExceeded =
		limitNotice?.code === "DAILY_CHAT_QUOTA_EXCEEDED" ||
		Boolean(quota && quota.chatTurnsUsed >= quota.chatTurnsLimit);
	const globalCapacityReached = limitNotice?.code === "DEMO_CAPACITY_REACHED";
	const rateLimited = limitNotice?.code === "RATE_LIMITED" && retryRemainingSec > 0;
	const limitLocked = rateLimited || dailyQuotaExceeded || globalCapacityReached;

	let limitNoticeText: string | null = null;
	let limitNoticeTone: "muted" | "warn" | "danger" = "warn";
	if (rateLimited) {
		limitNoticeText = m.chat_limit_rate_limited({ seconds: retryRemainingSec });
		limitNoticeTone = "warn";
	} else if (dailyQuotaExceeded) {
		const used = limitNotice?.used ?? quota?.chatTurnsUsed ?? 0;
		const limit = limitNotice?.limit ?? quota?.chatTurnsLimit ?? 0;
		limitNoticeText = m.chat_limit_daily_exceeded({ used, limit });
		limitNoticeTone = "danger";
	} else if (globalCapacityReached) {
		limitNoticeText = m.chat_limit_global_capacity();
		limitNoticeTone = "danger";
	} else if (limitNotice?.code === "MESSAGE_TOO_LONG") {
		limitNoticeText = m.chat_limit_message_too_long({
			limit: limitNotice.limit ?? limits.maxMessageChars,
		});
		limitNoticeTone = "warn";
	} else if (limitNotice?.code === "TOO_MANY_ATTACHMENTS") {
		limitNoticeText = m.chat_att_limit_reached({
			limit: limitNotice.limit ?? limits.maxAttachmentsPerTurn,
		});
		limitNoticeTone = "warn";
	} else if (limitNotice?.code === "TOOL_CALL_FAILED") {
		limitNoticeText = m.chat_limit_tool_call_failed();
		limitNoticeTone = "warn";
	} else if (limitNotice?.code === "STREAM_INTERRUPTED") {
		limitNoticeText = m.chat_limit_stream_interrupted();
		limitNoticeTone = "warn";
	}

	const handleAddFiles = useCallback(
		async (fileList: FileList | File[]) => {
			const files = Array.from(fileList);
			const remaining = Math.max(0, limits.maxAttachmentsPerTurn - attachmentsCountRef.current);
			if (remaining <= 0) {
				pushToast({
					message: m.chat_att_limit_reached({ limit: limits.maxAttachmentsPerTurn }),
					tone: "warn",
				});
				return;
			}
			const accepted = files.slice(0, remaining);
			if (files.length > remaining) {
				pushToast({
					message: m.chat_att_limit_reached({ limit: limits.maxAttachmentsPerTurn }),
					tone: "warn",
				});
			}
			for (const file of accepted) {
				const tempId = `tmp-${crypto.randomUUID().slice(0, 8)}`;
				setAttachments((prev) => [...prev, { tempId, filename: file.name, status: "uploading" }]);
				try {
					const ref = await uploadChatAttachment(threadId, file);
					setAttachments((prev) =>
						prev.map((item) => (item.tempId === tempId ? { ...item, status: "ready", ref } : item)),
					);
				} catch (err) {
					setAttachments((prev) => prev.filter((item) => item.tempId !== tempId));
					const msg =
						err instanceof ApiError && err.code === "ATTACHMENT_UNSUPPORTED_FORMAT"
							? m.chat_att_error_unsupported()
							: err instanceof ApiError && err.code === "ATTACHMENT_TOO_LARGE"
								? m.chat_att_error_too_large()
								: err instanceof ApiError && err.code === "RATE_LIMITED"
									? m.error_rate_limited({ seconds: err.retryAfterSec ?? 10 })
									: err instanceof ApiError && err.code === "DEMO_CAPACITY_REACHED"
										? m.error_demo_capacity()
										: m.chat_att_error_failed();
					pushToast({ message: msg, tone: "danger" });
				}
			}
		},
		[threadId, limits.maxAttachmentsPerTurn, pushToast],
	);

	const handleRemoveAttachment = useCallback(
		(tempId: string) => {
			setAttachments((prev) => {
				const target = prev.find((a) => a.tempId === tempId);
				if (target?.ref) {
					void deleteChatAttachment(threadId, target.ref.fileId).catch(() => {});
				}
				return prev.filter((a) => a.tempId !== tempId);
			});
		},
		[threadId],
	);

	const dispatchText = useCallback(
		(rawText: string, includeAttachments: boolean) => {
			if (limitLocked) return;
			const trimmed = rawText.trim();
			const readyRefs = includeAttachments
				? attachments.filter((a) => a.ref).map((a) => a.ref as NonNullable<DraftAttachment["ref"]>)
				: [];
			if (!trimmed && readyRefs.length === 0) return;

			const attLines = readyRefs.map(
				(r) =>
					`[Attachment: ${r.filename} | ${r.mimeType} | ${r.sizeBytes} bytes | r2Key: ${r.r2Key}]`,
			);
			const composed = [trimmed, ...attLines].filter(Boolean).join("\n\n");

			clearError();
			setLimitNotice((cur) =>
				cur?.code === "MESSAGE_TOO_LONG" ||
				cur?.code === "TOO_MANY_ATTACHMENTS" ||
				cur?.code === "TOOL_CALL_FAILED" ||
				cur?.code === "STREAM_INTERRUPTED"
					? null
					: cur,
			);
			onUserMessageTitle(trimmed || readyRefs[0]?.filename || m.chat_thread_default_title());
			void sendMessage({ text: composed });
			if (includeAttachments) {
				setInput("");
				setAttachments([]);
			}
		},
		[attachments, clearError, limitLocked, onUserMessageTitle, sendMessage],
	);

	const handleSelectSkill = useCallback(
		(skill: StarterSkill, promptText: string) => {
			if (skill.mode === "instant_briefing") {
				dispatchText(promptText, false);
			} else {
				// Templates populate composer for review; NEVER auto-send.
				setInput(promptText);
				textareaRef.current?.focus();
			}
		},
		[dispatchText],
	);

	const handleApproveTool = useCallback(
		(approvalId: string, approved: boolean) => {
			void addToolApprovalResponse({
				id: approvalId,
				approved,
			});
		},
		[addToolApprovalResponse],
	);

	const handleApproveToolsBatch = useCallback(
		(approvalIds: readonly string[], approved: boolean) => {
			for (const id of new Set(approvalIds)) {
				void addToolApprovalResponse({
					id,
					approved,
				});
			}
		},
		[addToolApprovalResponse],
	);

	const hasMessages = messages.length > 0;

	return (
		<div className="flex min-h-0 flex-1 flex-col gap-4">
			{isRecovering && (
				<div
					className="rounded-[8px] border px-3 py-2 text-[12.5px]"
					style={{
						backgroundColor: "var(--accent-primary-soft)",
						borderColor: "var(--accent-primary)",
						color: "var(--accent-primary)",
					}}
				>
					{m.chat_recovering_banner()}
				</div>
			)}

			{error && (
				<div
					className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border px-3 py-2 text-[13px]"
					style={{
						backgroundColor: "var(--status-danger-soft)",
						borderColor: "color-mix(in oklch, var(--status-danger) 30%, transparent)",
						color: "var(--status-danger)",
					}}
				>
					<span className="flex items-center gap-2">
						<WarningCircle size={15} weight="regular" aria-hidden="true" />
						{m.chat_error_banner()}
					</span>
					<Button size="sm" variant="secondary" onClick={clearError}>
						{m.common_dismiss()}
					</Button>
				</div>
			)}

			<div className="min-h-0 flex-1 overflow-y-auto pr-1">
				{!hasMessages ? (
					<div className="flex flex-col gap-6 pt-4">
						<section
							className="flex flex-col gap-2 rounded-[10px] border p-5"
							style={{
								backgroundColor: "var(--bg-surface)",
								borderColor: "var(--border-hairline)",
							}}
						>
							<div className="flex items-center gap-2">
								<Sparkle
									size={18}
									weight="regular"
									aria-hidden="true"
									style={{ color: "var(--accent-primary)" }}
								/>
								<h2
									className="text-[16px] font-medium tracking-[-0.015em]"
									style={{ color: "var(--ink-primary)" }}
								>
									{m.chat_empty_title()}
								</h2>
							</div>
							<p
								className="text-[13.5px] leading-relaxed"
								style={{ color: "var(--ink-secondary)" }}
							>
								{isStandalone ? m.chat_empty_standalone_body() : m.chat_empty_body()}
							</p>
						</section>
						<SkillStarters enabledPlugins={enabledPlugins} onSelectSkill={handleSelectSkill} />
					</div>
				) : (
					<MessageList
						messages={messages}
						isStreaming={isBusy}
						liveStatus={liveStatus}
						tasks={tasks}
						users={users}
						memories={memories}
						documents={documents}
						onApproveTool={handleApproveTool}
						onApproveToolsBatch={handleApproveToolsBatch}
						onUndoAudit={onUndoAudit}
						onResolveConflict={onResolveConflict}
						onInspectTask={(taskId) => openSidePane({ kind: "task", taskId })}
						onInspectMember={(userId) => openSidePane({ kind: "member", userId })}
						onOpenKnowledge={() => setSurface("knowledge")}
						onOpenAutomations={() => setSurface("automations")}
						onIngestComplete={() => void onRefreshData().catch(() => {})}
					/>
				)}
			</div>

			<div className="flex flex-col gap-2 pt-1">
				{hasMessages && (
					<div className="flex justify-end">
						<Button size="sm" variant="ghost" onClick={clearHistory} disabled={isBusy}>
							<Broom size={13} weight="regular" aria-hidden="true" />
							{m.chat_clear_thread()}
						</Button>
					</div>
				)}
				<Composer
					value={input}
					onChange={(next) => {
						setInput(next);
						setLimitNotice((cur) =>
							cur?.code === "MESSAGE_TOO_LONG" ||
							cur?.code === "TOO_MANY_ATTACHMENTS" ||
							cur?.code === "TOOL_CALL_FAILED" ||
							cur?.code === "STREAM_INTERRUPTED"
								? null
								: cur,
						);
					}}
					onSend={() => dispatchText(input, true)}
					onStop={() => void stop()}
					isBusy={isBusy}
					attachments={attachments}
					onAddFiles={(files) => void handleAddFiles(files)}
					onRemoveAttachment={handleRemoveAttachment}
					replyLanguageMode={replyLanguageMode}
					onReplyLanguageModeChange={setReplyLanguageMode}
					privacyMode={privacyMode}
					onPrivacyModeChange={setPrivacyMode}
					textareaRef={textareaRef}
					quota={quota}
					maxMessageChars={limits.maxMessageChars}
					limitLocked={limitLocked}
					limitNoticeText={limitNoticeText}
					limitNoticeTone={limitNoticeTone}
				/>
			</div>
		</div>
	);
}

export function ExecutiveChatView({
	workspaceId,
	initialQuota,
	limits,
	onQuotaUpdate,
	enabledPlugins,
	enabledOperationalCount,
	tasks,
	users,
	memories,
	documents,
	onRefreshData,
	onRefreshScheduling,
	onUndoAudit,
	onResolveConflict,
}: ExecutiveChatViewProps) {
	const { setSurface, pushToast } = useShell();
	const [threads, setThreads] = useState<ChatThreadMeta[]>(() => loadThreads(workspaceId));
	const [activeThreadId, setActiveThreadId] = useState<string>(() =>
		loadActiveThreadId(workspaceId, threads),
	);
	const [quota, setQuota] = useState<WorkspaceQuota | undefined>(initialQuota);

	useEffect(() => {
		if (initialQuota) {
			setQuota(initialQuota);
		}
	}, [initialQuota]);

	const handleQuotaChange = useCallback(
		(nextQuota: WorkspaceQuota) => {
			setQuota(nextQuota);
			onQuotaUpdate?.(nextQuota);
		},
		[onQuotaUpdate],
	);

	const updateThreads = useCallback(
		(next: ChatThreadMeta[]) => {
			setThreads(next);
			saveThreads(workspaceId, next);
		},
		[workspaceId],
	);

	const selectThread = useCallback(
		(id: string) => {
			setActiveThreadId(id);
			try {
				window.localStorage.setItem(activeThreadStorageKey(workspaceId), id);
			} catch {
				// ignore storage errors
			}
		},
		[workspaceId],
	);

	const handleCreateThread = useCallback(() => {
		if (threads.length >= limits.maxThreads) {
			pushToast({
				message: m.chat_thread_limit_reached({ limit: limits.maxThreads }),
				tone: "warn",
			});
			return;
		}
		const id = createThreadId();
		const next: ChatThreadMeta[] = [
			{ id, title: m.chat_thread_default_title(), updatedAt: Date.now() },
			...threads,
		];
		updateThreads(next);
		selectThread(id);
	}, [threads, limits.maxThreads, pushToast, updateThreads, selectThread]);

	const handleDeleteThread = useCallback(
		(id: string) => {
			if (threads.length <= 1) return;
			const next = threads.filter((t) => t.id !== id);
			updateThreads(next);
			if (activeThreadId === id && next[0]) {
				selectThread(next[0].id);
			}
		},
		[threads, activeThreadId, updateThreads, selectThread],
	);

	const handleUserMessageTitle = useCallback(
		(text: string) => {
			const clean = text.trim().slice(0, 32);
			if (!clean) return;
			setThreads((prev) => {
				const next = prev.map((t) =>
					t.id === activeThreadId && !t.hasCustomTitle
						? { ...t, title: clean, hasCustomTitle: true, updatedAt: Date.now() }
						: t.id === activeThreadId
							? { ...t, updatedAt: Date.now() }
							: t,
				);
				saveThreads(workspaceId, next);
				return next;
			});
		},
		[workspaceId, activeThreadId],
	);

	const isStandalone = enabledOperationalCount === 0;

	return (
		<div className="mx-auto flex h-full w-full max-w-[780px] flex-col gap-3 px-4 pt-14 pb-5 sm:px-6 md:pt-6">
			<header className="flex flex-wrap items-center justify-between gap-2">
				<div>
					<h1
						className="text-[20px] font-medium tracking-[-0.02em]"
						style={{ color: "var(--ink-primary)" }}
					>
						{m.nav_chat()}
					</h1>
					<p className="text-[13px]" style={{ color: "var(--ink-secondary)" }}>
						{m.chat_header_subtitle()}
					</p>
				</div>
				{isStandalone ? (
					<button
						type="button"
						onClick={() => setSurface("marketplace")}
						className="cursor-pointer rounded-full border-0 bg-transparent p-0"
					>
						<Badge tone="warn">{m.chat_standalone_pill()}</Badge>
					</button>
				) : (
					<Badge tone="accent">{m.chat_active_plugins({ count: enabledOperationalCount })}</Badge>
				)}
			</header>

			<ThreadList
				threads={threads}
				activeThreadId={activeThreadId}
				onSelect={selectThread}
				onCreate={handleCreateThread}
				onDelete={handleDeleteThread}
			/>

			<ChatSession
				key={`${workspaceId}--${activeThreadId}`}
				workspaceId={workspaceId}
				threadId={activeThreadId}
				isStandalone={isStandalone}
				quota={quota}
				limits={limits}
				onQuotaChange={handleQuotaChange}
				enabledPlugins={enabledPlugins}
				tasks={tasks}
				users={users}
				memories={memories}
				documents={documents}
				onRefreshData={onRefreshData}
				onRefreshScheduling={onRefreshScheduling}
				onUndoAudit={onUndoAudit}
				onResolveConflict={onResolveConflict}
				onUserMessageTitle={handleUserMessageTitle}
			/>
		</div>
	);
}
