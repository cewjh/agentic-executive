import { WarningCircle } from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
	MAX_ATTACHMENTS_PER_TURN,
	MAX_CHAT_MESSAGE_CHARS,
	MAX_DOC_CHUNKS,
	MAX_KB_TEXT_PDF_BYTES,
	MAX_WORKSPACE_KB_DOCS,
	MAX_WORKSPACE_KB_MEMORIES,
	MAX_WORKSPACE_TASKS,
	MAX_WORKSPACE_THREADS,
	MAX_WORKSPACE_USERS,
	type PluginId,
	WORKSPACE_TTL_HOURS,
} from "../shared/constants";
import type {
	KbDocument,
	KbMemory,
	KbMemoryKind,
	PluginSummary,
	RemoveUserMode,
	SessionInfo,
	TaskStatus,
	TaskWithDerived,
	User,
	WorkloadResponse,
	WorkspaceLimits,
	WorkspaceQuota,
} from "../shared/types";
import { AppShell } from "./components/shell/AppShell";
import { Button, EmptyState } from "./components/ui";
import { ExecutiveChatView } from "./features/chat/ExecutiveChatView";
import { KnowledgeHubView } from "./features/knowledge/KnowledgeHubView";
import { KnowledgeSourcePane } from "./features/knowledge/KnowledgeSourcePane";
import { MarketplaceView } from "./features/marketplace/MarketplaceView";
import { MemberEditorDialog } from "./features/workspace/MemberEditorDialog";
import { statusLabel, TaskEditorDialog } from "./features/workspace/TaskEditorDialog";
import { WorkspaceCompactPane } from "./features/workspace/WorkspaceCompactPane";
import { WorkspaceHubView } from "./features/workspace/WorkspaceHubView";
import {
	ApiError,
	type CreateTaskPayload,
	type CreateUserPayload,
	createKbMemory,
	createTask,
	createUser,
	deleteKbDocument,
	deleteKbMemory,
	deleteTask,
	fetchKbDocuments,
	fetchKbMemories,
	fetchPlugins,
	fetchSession,
	fetchTasks,
	fetchUsers,
	fetchWorkload,
	removeUser,
	resetSession,
	resolveKbConflict,
	togglePlugin,
	undoAuditAction,
	undoKbAuditAction,
	updateKbMemory,
	updateTask,
	updateUser,
	uploadKbDocument,
} from "./lib/api";
import * as m from "./paraglide/messages.js";
import { useLocale } from "./providers/LocaleProvider";
import { useShell } from "./providers/ShellProvider";

const DEFAULT_LIMITS: WorkspaceLimits = {
	ttlHours: WORKSPACE_TTL_HOURS,
	maxKbDocs: MAX_WORKSPACE_KB_DOCS,
	maxDocChunks: MAX_DOC_CHUNKS,
	maxKbFileBytes: MAX_KB_TEXT_PDF_BYTES,
	maxKbMemories: MAX_WORKSPACE_KB_MEMORIES,
	maxTasks: MAX_WORKSPACE_TASKS,
	maxUsers: MAX_WORKSPACE_USERS,
	maxThreads: MAX_WORKSPACE_THREADS,
	maxMessageChars: MAX_CHAT_MESSAGE_CHARS,
	maxAttachmentsPerTurn: MAX_ATTACHMENTS_PER_TURN,
};

function readStoredThreadIds(workspaceId: string): string[] {
	try {
		const raw = window.localStorage.getItem(`executive-chat-threads-v2:${workspaceId}`);
		if (!raw) return [];
		const parsed = JSON.parse(raw) as Array<{ id?: unknown }>;
		if (!Array.isArray(parsed)) return [];
		return parsed
			.map((t) => (t && typeof t.id === "string" ? t.id : ""))
			.filter((id) => id.length > 0 && id !== "default-thread")
			.slice(0, MAX_WORKSPACE_THREADS);
	} catch {
		return [];
	}
}

function clearStoredThreads(workspaceId: string): void {
	try {
		window.localStorage.removeItem(`executive-chat-threads-v2:${workspaceId}`);
		window.localStorage.removeItem(`executive-chat-active-thread-v2:${workspaceId}`);
	} catch {
		// ignore storage errors
	}
}

function mapApiErrorMessage(err: unknown, fallback: string, limits: WorkspaceLimits): string {
	if (err instanceof ApiError) {
		switch (err.code) {
			case "RATE_LIMITED":
				return m.error_rate_limited({ seconds: err.retryAfterSec ?? 10 });
			case "DAILY_UPLOAD_QUOTA_EXCEEDED":
				return m.kb_upload_daily_limit();
			case "WORKSPACE_DOC_LIMIT_REACHED":
				return m.kb_doc_limit_reached({ limit: limits.maxKbDocs });
			case "WORKSPACE_MEMORY_LIMIT_REACHED":
				return m.kb_mem_limit_reached({ limit: limits.maxKbMemories });
			case "WORKSPACE_TASK_LIMIT_REACHED":
				return m.workspace_task_limit_reached({ limit: limits.maxTasks });
			case "WORKSPACE_USER_LIMIT_REACHED":
				return m.workspace_user_limit_reached({ limit: limits.maxUsers });
			case "DEMO_CAPACITY_REACHED":
				return m.error_demo_capacity();
		}
	}
	return fallback;
}

export function App() {
	// Subscribe to LocaleProvider version so every surface re-renders on zero-reload TR/EN switch
	useLocale();
	const { surface, setSurface, sidePane, openSidePane, pushToast, dismissToast, toasts } =
		useShell();

	const [session, setSession] = useState<SessionInfo | null>(null);
	const [resettingSession, setResettingSession] = useState(false);
	const [plugins, setPlugins] = useState<PluginSummary[]>([]);
	const [tasks, setTasks] = useState<TaskWithDerived[]>([]);
	const [users, setUsers] = useState<User[]>([]);
	const [workload, setWorkload] = useState<WorkloadResponse | null>(null);
	const [kbDocuments, setKbDocuments] = useState<KbDocument[]>([]);
	const [kbMemories, setKbMemories] = useState<KbMemory[]>([]);
	const [activeIngests, setActiveIngests] = useState<
		Array<{ workflowId: string; filename: string }>
	>([]);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState(false);

	const [paneEditTask, setPaneEditTask] = useState<TaskWithDerived | null>(null);
	const [paneEditMember, setPaneEditMember] = useState<User | null>(null);

	const limits = session?.limits ?? DEFAULT_LIMITS;

	const refreshSession = useCallback(async () => {
		try {
			const nextSession = await fetchSession();
			setSession(nextSession);
		} catch {
			// silent quota refresh — keep existing UI state intact
		}
	}, []);

	const handleQuotaUpdate = useCallback((quota: WorkspaceQuota) => {
		setSession((prev) => (prev ? { ...prev, quota } : prev));
	}, []);

	const refreshWorkspace = useCallback(async () => {
		const [nextUsers, nextTasks, nextWorkload] = await Promise.all([
			fetchUsers(),
			fetchTasks(),
			fetchWorkload(),
		]);
		setUsers(nextUsers);
		setTasks(nextTasks);
		setWorkload(nextWorkload);
	}, []);

	const refreshKb = useCallback(async () => {
		const [nextDocs, nextMemories] = await Promise.all([fetchKbDocuments(), fetchKbMemories()]);
		setKbDocuments(nextDocs);
		setKbMemories(nextMemories);
	}, []);

	const refreshAll = useCallback(async () => {
		setLoadError(false);
		try {
			// Bootstrap signed session cookie BEFORE parallel API calls to avoid first-visit race
			const nextSession = await fetchSession();
			setSession(nextSession);
			const [nextPlugins] = await Promise.all([fetchPlugins(), refreshWorkspace(), refreshKb()]);
			setPlugins(nextPlugins);
		} catch (err) {
			setLoadError(true);
			pushToast({
				message: mapApiErrorMessage(err, m.common_error_generic(), DEFAULT_LIMITS),
				tone: "danger",
			});
		} finally {
			setLoading(false);
		}
	}, [refreshWorkspace, refreshKb, pushToast]);

	const handleResetSession = useCallback(async () => {
		if (resettingSession) return;
		const oldWsId = session?.workspaceId;
		const threadIds = oldWsId ? readStoredThreadIds(oldWsId) : undefined;
		setResettingSession(true);
		try {
			const fresh = await resetSession(threadIds);
			if (oldWsId) {
				clearStoredThreads(oldWsId);
			}
			setActiveIngests([]);
			setPaneEditTask(null);
			setPaneEditMember(null);
			setSession(fresh);
			const [nextPlugins] = await Promise.all([fetchPlugins(), refreshWorkspace(), refreshKb()]);
			setPlugins(nextPlugins);
			pushToast({ message: m.session_reset_done_toast(), tone: "safe" });
		} catch (err) {
			pushToast({
				message: mapApiErrorMessage(err, m.session_reset_failed_toast(), limits),
				tone: "danger",
			});
		} finally {
			setResettingSession(false);
		}
	}, [resettingSession, session?.workspaceId, refreshWorkspace, refreshKb, pushToast, limits]);

	useEffect(() => {
		void refreshAll();
	}, [refreshAll]);

	const enabledPlugins = useMemo(
		() => new Set<PluginId>(plugins.filter((p) => p.enabled).map((p) => p.id)),
		[plugins],
	);

	const readyOperationalCount = useMemo(
		() => plugins.filter((p) => p.enabled && p.availability.status === "ready").length,
		[plugins],
	);

	const handleTogglePlugin = async (id: PluginId, enabled: boolean) => {
		try {
			const updated = await togglePlugin(id, enabled);
			setPlugins((prev) => prev.map((p) => (p.id === id ? updated : p)));
		} catch (err) {
			pushToast({
				message: mapApiErrorMessage(err, m.marketplace_update_failed(), limits),
				tone: "danger",
			});
		}
	};

	const handleSaveTask = async (payload: CreateTaskPayload, taskId?: string) => {
		if (taskId) {
			const res = await updateTask(taskId, payload);
			await refreshWorkspace();
			pushToast({
				message: m.task_updated_toast({ key: res.task.key }),
				tone: "safe",
				undoAuditId: res.auditId,
				undoScope: "workspace",
			});
		} else {
			const res = await createTask(payload);
			await refreshWorkspace();
			pushToast({
				message: m.task_created_toast({ key: res.task.key }),
				tone: "safe",
				undoAuditId: res.auditId,
				undoScope: "workspace",
			});
		}
	};

	const handleMoveTaskStatus = async (task: TaskWithDerived, nextStatus: TaskStatus) => {
		try {
			const res = await updateTask(task.id, { status: nextStatus });
			await refreshWorkspace();
			pushToast({
				message: m.task_moved_toast({ key: res.task.key, status: statusLabel(nextStatus) }),
				tone: "safe",
				undoAuditId: res.auditId,
				undoScope: "workspace",
			});
		} catch (err) {
			pushToast({
				message: mapApiErrorMessage(err, m.common_error_generic(), limits),
				tone: "danger",
			});
		}
	};

	const handleReassignTask = async (task: TaskWithDerived, assigneeId: string | null) => {
		try {
			const res = await updateTask(task.id, { assigneeId });
			await refreshWorkspace();
			pushToast({
				message: m.task_updated_toast({ key: res.task.key }),
				tone: "safe",
				undoAuditId: res.auditId,
				undoScope: "workspace",
			});
		} catch (err) {
			pushToast({
				message: mapApiErrorMessage(err, m.common_error_generic(), limits),
				tone: "danger",
			});
		}
	};

	const handleDeleteTask = async (task: TaskWithDerived) => {
		try {
			const res = await deleteTask(task.id);
			await refreshWorkspace();
			pushToast({
				message: m.task_deleted_toast({ key: task.key }),
				tone: "warn",
				undoAuditId: res.auditId,
				undoScope: "workspace",
			});
		} catch (err) {
			pushToast({
				message: mapApiErrorMessage(err, m.common_error_generic(), limits),
				tone: "danger",
			});
		}
	};

	const handleSaveMember = async (payload: CreateUserPayload, userId?: string) => {
		if (userId) {
			const res = await updateUser(userId, payload);
			await refreshWorkspace();
			pushToast({
				message: m.team_updated_toast({ name: res.user.name }),
				tone: "safe",
				undoAuditId: res.auditId,
				undoScope: "workspace",
			});
		} else {
			const res = await createUser(payload);
			await refreshWorkspace();
			pushToast({
				message: m.team_created_toast({ name: res.user.name }),
				tone: "safe",
				undoAuditId: res.auditId,
				undoScope: "workspace",
			});
		}
	};

	const handleRemoveMember = async (
		user: User,
		mode: RemoveUserMode,
		reassignToUserId?: string,
	) => {
		const res = await removeUser(user.id, { mode, reassignToUserId });
		await refreshWorkspace();
		pushToast({
			message: m.team_removed_toast({ name: user.name }),
			tone: res.reversible ? "warn" : "danger",
			undoAuditId: res.reversible ? res.auditId : undefined,
			undoScope: res.reversible ? "workspace" : undefined,
		});
	};

	const handleUploadKbDocument = async (file: File) => {
		const res = await uploadKbDocument(file);
		if (res.duplicate) {
			pushToast({ message: m.kb_upload_duplicate(), tone: "neutral" });
		} else if (res.workflowId) {
			setActiveIngests((prev) => [
				{ workflowId: res.workflowId, filename: res.document.filename },
				...prev,
			]);
		}
		await Promise.all([refreshKb(), refreshSession()]);
	};

	const handleIngestComplete = async (workflowId: string) => {
		try {
			await refreshKb();
		} catch (err) {
			pushToast({
				message: mapApiErrorMessage(err, m.kb_error_generic(), limits),
				tone: "danger",
			});
		} finally {
			window.setTimeout(() => {
				setActiveIngests((prev) => prev.filter((item) => item.workflowId !== workflowId));
			}, 4000);
		}
	};

	const handleDeleteKbDocument = async (doc: KbDocument) => {
		try {
			const res = await deleteKbDocument(doc.id);
			await refreshKb();
			pushToast({
				message: m.kb_doc_deleted_toast({ title: doc.title }),
				tone: "warn",
				undoAuditId: res.auditId,
				undoScope: "kb",
			});
		} catch (err) {
			pushToast({
				message: mapApiErrorMessage(err, m.kb_error_generic(), limits),
				tone: "danger",
			});
		}
	};

	const handleAddKbMemory = async (payload: {
		kind: KbMemoryKind;
		content: string;
	}): Promise<boolean> => {
		try {
			const res = await createKbMemory({ ...payload, source: "inspector" });
			await refreshKb();
			if (res.outcome === "NOOP") {
				pushToast({ message: m.kb_mem_noop_toast(), tone: "neutral" });
			} else if (res.outcome === "CONFLICT") {
				pushToast({ message: m.kb_mem_conflict_toast(), tone: "warn" });
			} else {
				pushToast({ message: m.kb_mem_saved_toast(), tone: "safe" });
			}
			return true;
		} catch (err) {
			pushToast({
				message: mapApiErrorMessage(err, m.kb_error_generic(), limits),
				tone: "danger",
			});
			return false;
		}
	};

	const handleUpdateKbMemory = async (
		id: string,
		payload: { kind: KbMemoryKind; content: string },
	) => {
		try {
			await updateKbMemory(id, payload);
			await refreshKb();
			pushToast({ message: m.kb_mem_updated_toast(), tone: "safe" });
		} catch (err) {
			pushToast({
				message: mapApiErrorMessage(err, m.kb_error_generic(), limits),
				tone: "danger",
			});
		}
	};

	const handleResolveKbConflict = async (
		id: string,
		resolution: "replace_old" | "keep_both" | "cancel",
	) => {
		try {
			await resolveKbConflict(id, resolution);
			await refreshKb();
			pushToast({ message: m.kb_conflict_resolved_toast(), tone: "safe" });
		} catch (err) {
			pushToast({
				message: mapApiErrorMessage(err, m.kb_error_generic(), limits),
				tone: "danger",
			});
		}
	};

	const handleDeleteKbMemory = async (memory: KbMemory) => {
		try {
			const res = await deleteKbMemory(memory.id);
			await refreshKb();
			pushToast({
				message: m.kb_mem_deleted_toast(),
				tone: "warn",
				undoAuditId: res.auditId,
				undoScope: "kb",
			});
		} catch (err) {
			pushToast({
				message: mapApiErrorMessage(err, m.kb_error_generic(), limits),
				tone: "danger",
			});
		}
	};

	const handleUndo = async (auditId: string, toastId: string) => {
		const toast = toasts.find((t) => t.id === toastId);
		try {
			if (toast?.undoScope === "kb") {
				await undoKbAuditAction(auditId);
				await refreshKb();
			} else {
				await undoAuditAction(auditId);
				await refreshWorkspace();
			}
			dismissToast(toastId);
			pushToast({ message: m.common_undone(), tone: "safe" });
		} catch (err) {
			pushToast({
				message: mapApiErrorMessage(err, m.common_undo_failed(), limits),
				tone: "danger",
			});
		}
	};

	const isKbPane = sidePane?.kind === "kb-doc" || sidePane?.kind === "kb-memory";
	const sidePaneTitle =
		sidePane?.kind === "task"
			? m.pane_title_task()
			: sidePane?.kind === "member"
				? m.pane_title_member()
				: sidePane?.kind === "kb-doc"
					? m.pane_title_kb_doc()
					: sidePane?.kind === "kb-memory"
						? m.pane_title_kb_memory()
						: m.pane_title_workspace();

	const renderSurface = () => {
		if (loading) {
			return (
				<div
					className="flex h-full items-center justify-center p-6 text-[13.5px]"
					style={{ color: "var(--ink-muted)" }}
				>
					{m.common_loading()}
				</div>
			);
		}
		if (loadError) {
			return (
				<div className="mx-auto flex w-full max-w-[720px] flex-col px-4 pt-16 pb-10 sm:px-6">
					<EmptyState
						icon={<WarningCircle size={20} weight="regular" aria-hidden="true" />}
						title={m.health_error()}
						description={m.common_error_generic()}
						action={
							<Button
								variant="primary"
								onClick={() => {
									setLoading(true);
									void refreshAll();
								}}
							>
								{m.common_retry()}
							</Button>
						}
					/>
				</div>
			);
		}
		if (surface === "marketplace") {
			return <MarketplaceView plugins={plugins} onToggle={handleTogglePlugin} />;
		}
		if (surface === "workspace") {
			return (
				<WorkspaceHubView
					pluginEnabled={enabledPlugins.has("workspace-hub")}
					tasks={tasks}
					users={users}
					workload={workload}
					onSaveTask={handleSaveTask}
					onMoveTaskStatus={handleMoveTaskStatus}
					onDeleteTask={handleDeleteTask}
					onSaveMember={handleSaveMember}
					onRemoveMember={handleRemoveMember}
				/>
			);
		}
		if (surface === "knowledge") {
			return (
				<KnowledgeHubView
					pluginEnabled={enabledPlugins.has("knowledge-hub")}
					documents={kbDocuments}
					memories={kbMemories}
					activeIngests={activeIngests}
					maxDocs={limits.maxKbDocs}
					maxMemories={limits.maxKbMemories}
					onUploadDocument={handleUploadKbDocument}
					onIngestComplete={(wfId) => void handleIngestComplete(wfId)}
					onDeleteDocument={handleDeleteKbDocument}
					onAddMemory={handleAddKbMemory}
					onResolveConflict={handleResolveKbConflict}
					onDeleteMemory={handleDeleteKbMemory}
				/>
			);
		}
		if (!session) {
			return (
				<div
					className="flex h-full items-center justify-center p-6 text-[13.5px]"
					style={{ color: "var(--ink-muted)" }}
				>
					{m.common_loading()}
				</div>
			);
		}
		return (
			<ExecutiveChatView
				key={session.workspaceId}
				workspaceId={session.workspaceId}
				initialQuota={session.quota}
				limits={limits}
				onQuotaUpdate={handleQuotaUpdate}
				enabledPlugins={enabledPlugins}
				enabledOperationalCount={readyOperationalCount}
				tasks={tasks}
				users={users}
				memories={kbMemories}
				documents={kbDocuments}
				onRefreshData={async () => {
					await Promise.all([refreshWorkspace(), refreshKb(), refreshSession()]);
				}}
				onUndoAudit={async (auditId, scope) => {
					try {
						if (scope === "kb") {
							await undoKbAuditAction(auditId);
							await refreshKb();
						} else {
							await undoAuditAction(auditId);
							await refreshWorkspace();
						}
						pushToast({ message: m.common_undone(), tone: "safe" });
						return true;
					} catch (err) {
						pushToast({
							message: mapApiErrorMessage(err, m.common_undo_failed(), limits),
							tone: "danger",
						});
						return false;
					}
				}}
				onResolveConflict={async (id, resolution) => {
					try {
						await resolveKbConflict(id, resolution);
						await refreshKb();
						pushToast({ message: m.kb_conflict_resolved_toast(), tone: "safe" });
						return true;
					} catch (err) {
						pushToast({
							message: mapApiErrorMessage(err, m.kb_error_generic(), limits),
							tone: "danger",
						});
						return false;
					}
				}}
			/>
		);
	};

	return (
		<>
			<AppShell
				enabledPlugins={enabledPlugins}
				sessionTtlHours={limits.ttlHours}
				onResetSession={handleResetSession}
				sidePaneTitle={sidePaneTitle}
				onSidePaneExpandFull={() => setSurface(isKbPane ? "knowledge" : "workspace")}
				onUndoToast={(auditId, toastId) => void handleUndo(auditId, toastId)}
				sidePaneContent={
					isKbPane ? (
						<KnowledgeSourcePane
							target={sidePane}
							memories={kbMemories}
							onUpdateMemory={handleUpdateKbMemory}
						/>
					) : (
						<WorkspaceCompactPane
							pluginEnabled={enabledPlugins.has("workspace-hub")}
							target={sidePane}
							tasks={tasks}
							users={users}
							workload={workload}
							onMoveTaskStatus={handleMoveTaskStatus}
							onReassignTask={handleReassignTask}
							onEditTask={(t) => setPaneEditTask(t)}
							onEditMember={(u) => setPaneEditMember(u)}
							onInspectTask={(taskId) => openSidePane({ kind: "task", taskId })}
						/>
					)
				}
			>
				{renderSurface()}
			</AppShell>

			<TaskEditorDialog
				open={paneEditTask !== null}
				task={paneEditTask}
				users={users}
				onClose={() => setPaneEditTask(null)}
				onSubmit={handleSaveTask}
			/>
			<MemberEditorDialog
				open={paneEditMember !== null}
				user={paneEditMember}
				onClose={() => setPaneEditMember(null)}
				onSubmit={handleSaveMember}
			/>
		</>
	);
}
