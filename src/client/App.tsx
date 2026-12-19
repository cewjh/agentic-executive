import { BookOpen, WarningCircle } from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { PluginId } from "../shared/constants";
import type {
	PluginSummary,
	RemoveUserMode,
	TaskStatus,
	TaskWithDerived,
	User,
	WorkloadResponse,
} from "../shared/types";
import { AppShell } from "./components/shell/AppShell";
import { Button, EmptyState } from "./components/ui";
import { ChatPlaceholderView } from "./features/chat/ChatPlaceholderView";
import { MarketplaceView } from "./features/marketplace/MarketplaceView";
import { MemberEditorDialog } from "./features/workspace/MemberEditorDialog";
import { statusLabel, TaskEditorDialog } from "./features/workspace/TaskEditorDialog";
import { WorkspaceCompactPane } from "./features/workspace/WorkspaceCompactPane";
import { WorkspaceHubView } from "./features/workspace/WorkspaceHubView";
import {
	type CreateTaskPayload,
	type CreateUserPayload,
	createTask,
	createUser,
	deleteTask,
	fetchPlugins,
	fetchTasks,
	fetchUsers,
	fetchWorkload,
	removeUser,
	togglePlugin,
	undoAuditAction,
	updateTask,
	updateUser,
} from "./lib/api";
import * as m from "./paraglide/messages.js";
import { useLocale } from "./providers/LocaleProvider";
import { useShell } from "./providers/ShellProvider";

export function App() {
	// Subscribe to LocaleProvider version so every surface re-renders on zero-reload TR/EN switch
	useLocale();
	const { surface, setSurface, sidePane, openSidePane, pushToast, dismissToast } = useShell();

	const [plugins, setPlugins] = useState<PluginSummary[]>([]);
	const [tasks, setTasks] = useState<TaskWithDerived[]>([]);
	const [users, setUsers] = useState<User[]>([]);
	const [workload, setWorkload] = useState<WorkloadResponse | null>(null);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState(false);

	const [paneEditTask, setPaneEditTask] = useState<TaskWithDerived | null>(null);
	const [paneEditMember, setPaneEditMember] = useState<User | null>(null);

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

	const refreshAll = useCallback(async () => {
		setLoadError(false);
		try {
			const [nextPlugins] = await Promise.all([fetchPlugins(), refreshWorkspace()]);
			setPlugins(nextPlugins);
		} catch {
			setLoadError(true);
			pushToast({ message: m.common_error_generic(), tone: "danger" });
		} finally {
			setLoading(false);
		}
	}, [refreshWorkspace, pushToast]);

	useEffect(() => {
		void refreshAll();
	}, [refreshAll]);

	const readyOperationalCount = useMemo(
		() => plugins.filter((p) => p.enabled && p.availability.status === "ready").length,
		[plugins],
	);

	const enabledPlugins = useMemo(
		() => new Set<PluginId>(plugins.filter((p) => p.enabled).map((p) => p.id)),
		[plugins],
	);

	const handleTogglePlugin = async (id: PluginId, enabled: boolean) => {
		try {
			const updated = await togglePlugin(id, enabled);
			setPlugins((prev) => prev.map((p) => (p.id === id ? updated : p)));
		} catch {
			pushToast({ message: m.marketplace_update_failed(), tone: "danger" });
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
			});
		} else {
			const res = await createTask(payload);
			await refreshWorkspace();
			pushToast({
				message: m.task_created_toast({ key: res.task.key }),
				tone: "safe",
				undoAuditId: res.auditId,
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
			});
		} catch {
			pushToast({ message: m.common_error_generic(), tone: "danger" });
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
			});
		} catch {
			pushToast({ message: m.common_error_generic(), tone: "danger" });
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
			});
		} catch {
			pushToast({ message: m.common_error_generic(), tone: "danger" });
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
			});
		} else {
			const res = await createUser(payload);
			await refreshWorkspace();
			pushToast({
				message: m.team_created_toast({ name: res.user.name }),
				tone: "safe",
				undoAuditId: res.auditId,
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
		});
	};

	const handleUndo = async (auditId: string, toastId: string) => {
		try {
			await undoAuditAction(auditId);
			dismissToast(toastId);
			await refreshWorkspace();
			pushToast({ message: m.common_undone(), tone: "safe" });
		} catch {
			pushToast({ message: m.common_undo_failed(), tone: "danger" });
		}
	};

	const sidePaneTitle =
		sidePane?.kind === "task"
			? m.pane_title_task()
			: sidePane?.kind === "member"
				? m.pane_title_member()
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
			const kbOn = enabledPlugins.has("knowledge-hub");
			return (
				<div className="mx-auto flex w-full max-w-[720px] flex-col px-4 pt-16 pb-10 sm:px-6">
					<EmptyState
						icon={
							kbOn ? (
								<BookOpen size={20} weight="regular" aria-hidden="true" />
							) : (
								<WarningCircle size={20} weight="regular" aria-hidden="true" />
							)
						}
						title={kbOn ? m.kb_placeholder_title() : m.kb_disabled_title()}
						description={kbOn ? m.kb_placeholder_body() : m.kb_disabled_body()}
						action={
							kbOn ? undefined : (
								<Button variant="primary" onClick={() => setSurface("marketplace")}>
									{m.common_enable_in_marketplace()}
								</Button>
							)
						}
					/>
				</div>
			);
		}
		return (
			<ChatPlaceholderView
				enabledOperationalCount={readyOperationalCount}
				workspaceEnabled={enabledPlugins.has("workspace-hub")}
				workload={workload}
				tasks={tasks}
			/>
		);
	};

	return (
		<>
			<AppShell
				enabledPlugins={enabledPlugins}
				sidePaneTitle={sidePaneTitle}
				onSidePaneExpandFull={() => setSurface("workspace")}
				onUndoToast={(auditId, toastId) => void handleUndo(auditId, toastId)}
				sidePaneContent={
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
