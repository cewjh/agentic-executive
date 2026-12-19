import { Kanban, ListBullets, Plus, Users, WarningCircle } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import type {
	RemoveUserMode,
	TaskPriority,
	TaskStatus,
	TaskWithDerived,
	User,
	WorkloadResponse,
} from "../../../shared/types";
import { Badge, Button, EmptyState, Input, Select, Tabs } from "../../components/ui";
import type { CreateTaskPayload, CreateUserPayload } from "../../lib/api";
import * as m from "../../paraglide/messages.js";
import { useShell } from "../../providers/ShellProvider";
import { DeleteMemberDialog } from "./DeleteMemberDialog";
import { MemberEditorDialog } from "./MemberEditorDialog";
import { TaskEditorDialog } from "./TaskEditorDialog";
import { TasksBoard } from "./TasksBoard";
import { TasksList } from "./TasksList";
import { TeamWorkloadView } from "./TeamWorkloadView";

export interface WorkspaceHubViewProps {
	pluginEnabled: boolean;
	tasks: readonly TaskWithDerived[];
	users: readonly User[];
	workload: WorkloadResponse | null;
	onSaveTask: (payload: CreateTaskPayload, taskId?: string) => Promise<void>;
	onMoveTaskStatus: (task: TaskWithDerived, nextStatus: TaskStatus) => Promise<void>;
	onDeleteTask: (task: TaskWithDerived) => Promise<void>;
	onSaveMember: (payload: CreateUserPayload, userId?: string) => Promise<void>;
	onRemoveMember: (user: User, mode: RemoveUserMode, reassignToUserId?: string) => Promise<void>;
}

export function WorkspaceHubView({
	pluginEnabled,
	tasks,
	users,
	workload,
	onSaveTask,
	onMoveTaskStatus,
	onDeleteTask,
	onSaveMember,
	onRemoveMember,
}: WorkspaceHubViewProps) {
	const { setSurface, openSidePane } = useShell();
	const [subTab, setSubTab] = useState<"tasks" | "team">("tasks");
	const [viewMode, setViewMode] = useState<"board" | "list">("board");
	const [search, setSearch] = useState("");
	const [priorityFilter, setPriorityFilter] = useState<TaskPriority | "">("");
	const [assigneeFilter, setAssigneeFilter] = useState("");
	const [overdueOnly, setOverdueOnly] = useState(false);

	const [taskDialogOpen, setTaskDialogOpen] = useState(false);
	const [editingTask, setEditingTask] = useState<TaskWithDerived | null>(null);
	const [memberDialogOpen, setMemberDialogOpen] = useState(false);
	const [editingMember, setEditingMember] = useState<User | null>(null);
	const [removingMember, setRemovingMember] = useState<User | null>(null);

	const usersById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);

	const filteredTasks = useMemo(() => {
		const q = search.trim().toLocaleLowerCase("tr-TR");
		return tasks.filter((t) => {
			if (overdueOnly && !t.isOverdue) return false;
			if (priorityFilter && t.priority !== priorityFilter) return false;
			if (assigneeFilter && t.assigneeId !== assigneeFilter) return false;
			if (q) {
				const hay = `${t.key} ${t.title} ${t.description}`.toLocaleLowerCase("tr-TR");
				if (!hay.includes(q)) return false;
			}
			return true;
		});
	}, [tasks, search, priorityFilter, assigneeFilter, overdueOnly]);

	if (!pluginEnabled) {
		return (
			<div className="mx-auto flex w-full max-w-[720px] flex-col px-4 pt-16 pb-10 sm:px-6">
				<EmptyState
					icon={<WarningCircle size={20} weight="regular" aria-hidden="true" />}
					title={m.workspace_disabled_title()}
					description={m.workspace_disabled_body()}
					action={
						<Button variant="primary" onClick={() => setSurface("marketplace")}>
							{m.common_enable_in_marketplace()}
						</Button>
					}
				/>
			</div>
		);
	}

	return (
		<div className="mx-auto flex w-full max-w-[1280px] flex-col gap-5 px-4 pt-14 pb-10 sm:px-6 md:pt-8">
			{/* Header */}
			<header className="flex flex-wrap items-start justify-between gap-4">
				<div>
					<h1
						className="text-[20px] font-medium tracking-[-0.02em]"
						style={{ color: "var(--ink-primary)" }}
					>
						{m.workspace_title()}
					</h1>
					<p className="text-[14px]" style={{ color: "var(--ink-secondary)" }}>
						{m.workspace_subtitle()}
					</p>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<Button
						variant="secondary"
						onClick={() => {
							setEditingMember(null);
							setMemberDialogOpen(true);
						}}
					>
						<Plus size={15} weight="regular" aria-hidden="true" />
						{m.workspace_new_member()}
					</Button>
					<Button
						variant="primary"
						onClick={() => {
							setEditingTask(null);
							setTaskDialogOpen(true);
						}}
					>
						<Plus size={15} weight="regular" aria-hidden="true" />
						{m.workspace_new_task()}
					</Button>
				</div>
			</header>

			{/* KPI pills */}
			<div className="flex flex-wrap items-center gap-2">
				<Badge tone="neutral" mono>
					{m.workspace_kpi_active()}: {workload?.summary.totalActiveTasks ?? 0}
				</Badge>
				<Badge tone={(workload?.summary.totalOverdue ?? 0) > 0 ? "warn" : "safe"} mono>
					{m.workspace_kpi_overdue()}: {workload?.summary.totalOverdue ?? 0}
				</Badge>
				<Badge tone={(workload?.summary.totalOverdueP0 ?? 0) > 0 ? "danger" : "safe"} mono>
					{m.workspace_kpi_p0()}: {workload?.summary.totalOverdueP0 ?? 0}
				</Badge>
				<Badge tone={(workload?.summary.overloadedCount ?? 0) > 0 ? "danger" : "safe"} mono>
					{m.workspace_kpi_overloaded()}: {workload?.summary.overloadedCount ?? 0}
				</Badge>
			</div>

			{/* Sub-tabs + view switcher */}
			<div className="flex flex-wrap items-center justify-between gap-3">
				<Tabs
					ariaLabel={m.workspace_title()}
					value={subTab}
					onChange={setSubTab}
					items={[
						{
							id: "tasks",
							label: m.workspace_tab_tasks(),
							count: tasks.length,
							icon: <Kanban size={15} weight="regular" aria-hidden="true" />,
						},
						{
							id: "team",
							label: m.workspace_tab_team(),
							count: users.length,
							icon: <Users size={15} weight="regular" aria-hidden="true" />,
						},
					]}
				/>

				{subTab === "tasks" && (
					<Tabs
						ariaLabel={m.workspace_tab_tasks()}
						value={viewMode}
						onChange={setViewMode}
						items={[
							{
								id: "board",
								label: m.workspace_view_board(),
								icon: <Kanban size={14} weight="regular" aria-hidden="true" />,
							},
							{
								id: "list",
								label: m.workspace_view_list(),
								icon: <ListBullets size={14} weight="regular" aria-hidden="true" />,
							},
						]}
					/>
				)}
			</div>

			{/* Filters */}
			{subTab === "tasks" && (
				<div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
					<Input
						type="search"
						aria-label={m.common_search()}
						placeholder={m.common_search()}
						value={search}
						onChange={(e) => setSearch(e.target.value)}
					/>
					<Select
						aria-label={m.workspace_filter_priority()}
						value={priorityFilter}
						onChange={(e) => setPriorityFilter(e.target.value as TaskPriority | "")}
					>
						<option value="">
							{m.workspace_filter_priority()}: {m.common_all()}
						</option>
						<option value="p0">{m.priority_p0()}</option>
						<option value="p1">{m.priority_p1()}</option>
						<option value="p2">{m.priority_p2()}</option>
						<option value="p3">{m.priority_p3()}</option>
					</Select>
					<Select
						aria-label={m.workspace_filter_assignee()}
						value={assigneeFilter}
						onChange={(e) => setAssigneeFilter(e.target.value)}
					>
						<option value="">
							{m.workspace_filter_assignee()}: {m.common_all()}
						</option>
						{users.map((u) => (
							<option key={u.id} value={u.id}>
								{u.name}
							</option>
						))}
					</Select>
					<label
						className="flex h-9 cursor-pointer items-center gap-2 rounded-[8px] border px-3 text-[13px]"
						style={{
							backgroundColor: overdueOnly ? "var(--status-danger-soft)" : "var(--bg-surface)",
							borderColor: overdueOnly
								? "color-mix(in oklch, var(--status-danger) 35%, transparent)"
								: "var(--border-strong)",
							color: overdueOnly ? "var(--status-danger)" : "var(--ink-secondary)",
						}}
					>
						<input
							type="checkbox"
							checked={overdueOnly}
							onChange={(e) => setOverdueOnly(e.target.checked)}
							className="h-4 w-4 accent-[var(--status-danger)]"
						/>
						<span className="truncate">{m.workspace_filter_overdue()}</span>
					</label>
				</div>
			)}

			{/* Content */}
			{subTab === "tasks" ? (
				filteredTasks.length === 0 ? (
					<EmptyState
						icon={<Kanban size={20} weight="regular" aria-hidden="true" />}
						title={m.workspace_empty_tasks()}
					/>
				) : viewMode === "board" ? (
					<TasksBoard
						tasks={filteredTasks}
						usersById={usersById}
						onInspect={(taskId) => openSidePane({ kind: "task", taskId })}
						onMoveStatus={onMoveTaskStatus}
						onEdit={(t) => {
							setEditingTask(t);
							setTaskDialogOpen(true);
						}}
						onDelete={onDeleteTask}
					/>
				) : (
					<TasksList
						tasks={filteredTasks}
						usersById={usersById}
						onInspect={(taskId) => openSidePane({ kind: "task", taskId })}
						onMoveStatus={onMoveTaskStatus}
						onEdit={(t) => {
							setEditingTask(t);
							setTaskDialogOpen(true);
						}}
						onDelete={onDeleteTask}
					/>
				)
			) : !workload || workload.members.length === 0 ? (
				<EmptyState
					icon={<Users size={20} weight="regular" aria-hidden="true" />}
					title={m.workspace_empty_team()}
				/>
			) : (
				<TeamWorkloadView
					members={workload.members}
					onInspect={(userId) => openSidePane({ kind: "member", userId })}
					onEdit={(u) => {
						setEditingMember(u);
						setMemberDialogOpen(true);
					}}
					onRemove={(u) => setRemovingMember(u)}
				/>
			)}

			{/* Dialogs */}
			<TaskEditorDialog
				open={taskDialogOpen}
				task={editingTask}
				users={users}
				onClose={() => setTaskDialogOpen(false)}
				onSubmit={onSaveTask}
			/>
			<MemberEditorDialog
				open={memberDialogOpen}
				user={editingMember}
				onClose={() => setMemberDialogOpen(false)}
				onSubmit={onSaveMember}
			/>
			<DeleteMemberDialog
				open={removingMember !== null}
				user={removingMember}
				onClose={() => setRemovingMember(null)}
				onConfirm={onRemoveMember}
			/>
		</div>
	);
}
