import { useAgentChat } from "@cloudflare/ai-chat/react";
import { Broom, Sparkle, WarningCircle } from "@phosphor-icons/react";
import { useAgent } from "agents/react";
import { useCallback, useRef, useState } from "react";
import type { PluginId } from "../../../shared/constants";
import type {
	ExecutiveAgentState,
	KbDocument,
	KbMemory,
	PrivacyMode,
	ReplyLanguageMode,
	StarterSkill,
	TaskWithDerived,
	User,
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

const THREADS_STORAGE_KEY = "executive-chat-threads-v1";
const ACTIVE_THREAD_KEY = "executive-chat-active-thread-v1";

function loadThreads(): ChatThreadMeta[] {
	try {
		const raw = window.localStorage.getItem(THREADS_STORAGE_KEY);
		if (raw) {
			const parsed = JSON.parse(raw) as ChatThreadMeta[];
			if (Array.isArray(parsed) && parsed.length > 0) {
				return parsed;
			}
		}
	} catch {
		// ignore storage errors
	}
	return [{ id: "default-thread", title: m.chat_thread_default_title(), updatedAt: Date.now() }];
}

function saveThreads(threads: readonly ChatThreadMeta[]): void {
	try {
		window.localStorage.setItem(THREADS_STORAGE_KEY, JSON.stringify(threads));
	} catch {
		// ignore quota errors
	}
}

function loadActiveThreadId(threads: readonly ChatThreadMeta[]): string {
	try {
		const saved = window.localStorage.getItem(ACTIVE_THREAD_KEY);
		if (saved && threads.some((t) => t.id === saved)) return saved;
	} catch {
		// ignore storage errors
	}
	return threads[0]?.id ?? "default-thread";
}

function createThreadId(): string {
	return `thread-${crypto.randomUUID().slice(0, 8)}`;
}

export interface ExecutiveChatViewProps {
	enabledPlugins: ReadonlySet<PluginId>;
	enabledOperationalCount: number;
	tasks: readonly TaskWithDerived[];
	users: readonly User[];
	memories: readonly KbMemory[];
	documents: readonly KbDocument[];
	onRefreshData: () => Promise<void>;
	onUndoAudit: (auditId: string, scope: "workspace" | "kb") => Promise<boolean>;
	onResolveConflict: (
		id: string,
		resolution: "replace_old" | "keep_both" | "cancel",
	) => Promise<boolean>;
}

interface ChatSessionProps extends Omit<ExecutiveChatViewProps, "enabledOperationalCount"> {
	threadId: string;
	isStandalone: boolean;
	onUserMessageTitle: (text: string) => void;
}

function ChatSession({
	threadId,
	isStandalone,
	enabledPlugins,
	tasks,
	users,
	memories,
	documents,
	onRefreshData,
	onUndoAudit,
	onResolveConflict,
	onUserMessageTitle,
}: ChatSessionProps) {
	const { locale } = useLocale();
	const { openSidePane, setSurface, pushToast } = useShell();

	const [input, setInput] = useState("");
	const [attachments, setAttachments] = useState<DraftAttachment[]>([]);
	const [replyLanguageMode, setReplyLanguageMode] = useState<ReplyLanguageMode>("auto");
	const [privacyMode, setPrivacyMode] = useState<PrivacyMode>("standard");
	const [liveStatus, setLiveStatus] = useState<{
		code: string;
		params?: Record<string, string | number>;
	} | null>(null);
	const textareaRef = useRef<HTMLTextAreaElement | null>(null);
	const optionsRef = useRef({ locale, replyLanguageMode, privacyMode });
	optionsRef.current = { locale, replyLanguageMode, privacyMode };

	const agent = useAgent<ExecutiveAgentState>({
		agent: "executive-chat-agent",
		name: threadId,
		onStateUpdate: (nextState) => {
			if (nextState?.replyLanguageMode) {
				setReplyLanguageMode(nextState.replyLanguageMode);
			}
			if (nextState?.privacyMode) {
				setPrivacyMode(nextState.privacyMode);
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
			}
		},
		onTurnEnd: () => {
			setLiveStatus(null);
			void onRefreshData();
		},
	});

	const isBusy = status === "submitted" || status === "streaming" || isStreaming;

	const handleAddFiles = useCallback(
		async (fileList: FileList | File[]) => {
			const files = Array.from(fileList);
			for (const file of files) {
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
								: m.chat_att_error_failed();
					pushToast({ message: msg, tone: "danger" });
				}
			}
		},
		[threadId, pushToast],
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
			onUserMessageTitle(trimmed || readyRefs[0]?.filename || m.chat_thread_default_title());
			void sendMessage({ text: composed });
			if (includeAttachments) {
				setInput("");
				setAttachments([]);
			}
		},
		[attachments, clearError, onUserMessageTitle, sendMessage],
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
						onUndoAudit={onUndoAudit}
						onResolveConflict={onResolveConflict}
						onInspectTask={(taskId) => openSidePane({ kind: "task", taskId })}
						onInspectMember={(userId) => openSidePane({ kind: "member", userId })}
						onOpenKnowledge={() => setSurface("knowledge")}
						onIngestComplete={() => void onRefreshData()}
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
					onChange={setInput}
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
				/>
			</div>
		</div>
	);
}

export function ExecutiveChatView({
	enabledPlugins,
	enabledOperationalCount,
	tasks,
	users,
	memories,
	documents,
	onRefreshData,
	onUndoAudit,
	onResolveConflict,
}: ExecutiveChatViewProps) {
	const { setSurface } = useShell();
	const [threads, setThreads] = useState<ChatThreadMeta[]>(() => loadThreads());
	const [activeThreadId, setActiveThreadId] = useState<string>(() => loadActiveThreadId(threads));

	const updateThreads = useCallback((next: ChatThreadMeta[]) => {
		setThreads(next);
		saveThreads(next);
	}, []);

	const selectThread = useCallback((id: string) => {
		setActiveThreadId(id);
		try {
			window.localStorage.setItem(ACTIVE_THREAD_KEY, id);
		} catch {
			// ignore storage errors
		}
	}, []);

	const handleCreateThread = useCallback(() => {
		const id = createThreadId();
		const next: ChatThreadMeta[] = [
			{ id, title: m.chat_thread_default_title(), updatedAt: Date.now() },
			...threads,
		];
		updateThreads(next);
		selectThread(id);
	}, [threads, updateThreads, selectThread]);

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
				saveThreads(next);
				return next;
			});
		},
		[activeThreadId],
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
				key={activeThreadId}
				threadId={activeThreadId}
				isStandalone={isStandalone}
				enabledPlugins={enabledPlugins}
				tasks={tasks}
				users={users}
				memories={memories}
				documents={documents}
				onRefreshData={onRefreshData}
				onUndoAudit={onUndoAudit}
				onResolveConflict={onResolveConflict}
				onUserMessageTitle={handleUserMessageTitle}
			/>
		</div>
	);
}
