import { formatDate, formatPercent } from "../../../shared/i18n/format";
import type { TaskStatus, TaskWithDerived, User, WorkloadResponse } from "../../../shared/types";
import { Badge, Button, Select } from "../../components/ui";
import * as m from "../../paraglide/messages.js";
import { useLocale } from "../../providers/LocaleProvider";
import type { SidePaneTarget } from "../../providers/ShellProvider";
import { priorityLabel, statusLabel } from "./TaskEditorDialog";

export interface WorkspaceCompactPaneProps {
	pluginEnabled: boolean;
	target: SidePaneTarget;
	tasks: readonly TaskWithDerived[];
	users: readonly User[];
	workload: WorkloadResponse | null;
	onMoveTaskStatus: (task: TaskWithDerived, nextStatus: TaskStatus) => Promise<void>;
	onReassignTask: (task: TaskWithDerived, assigneeId: string | null) => Promise<void>;
	onEditTask: (task: TaskWithDerived) => void;
	onEditMember: (user: User) => void;
	onInspectTask: (taskId: string) => void;
}

const ALL_STATUSES: readonly TaskStatus[] = [
	"backlog",
	"todo",
	"in_progress",
	"in_review",
	"done",
	"cancelled",
];

export function WorkspaceCompactPane({
	pluginEnabled,
	target,
	tasks,
	users,
	workload,
	onMoveTaskStatus,
	onReassignTask,
	onEditTask,
	onEditMember,
	onInspectTask,
}: WorkspaceCompactPaneProps) {
	const { locale } = useLocale();

	if (!target) return null;
	if (!pluginEnabled) {
		return (
			<p className="text-[13px]" style={{ color: "var(--ink-secondary)" }}>
				{m.workspace_disabled_body()}
			</p>
		);
	}

	if (target.kind === "task") {
		const task = tasks.find((t) => t.id === target.taskId);
		if (!task) {
			return (
				<p className="text-[13px]" style={{ color: "var(--ink-muted)" }}>
					{m.workspace_empty_tasks()}
				</p>
			);
		}
		return (
			<div className="flex flex-col gap-4">
				<div className="flex flex-wrap items-center gap-2">
					<span className="font-mono text-[12px]" style={{ color: "var(--ink-muted)" }}>
						{task.key}
					</span>
					<Badge
						tone={task.priority === "p0" ? "danger" : task.priority === "p1" ? "warn" : "neutral"}
					>
						{priorityLabel(task.priority)}
					</Badge>
					{task.isOverdue && (
						<Badge tone="danger" mono>
							{m.task_overdue_days({ days: task.daysOverdue })}
						</Badge>
					)}
				</div>

				<div>
					<h3
						className="text-[16px] font-medium leading-snug"
						style={{ color: "var(--ink-primary)" }}
					>
						{task.title}
					</h3>
					{task.description && (
						<p
							className="mt-1.5 text-[13.5px] leading-relaxed"
							style={{ color: "var(--ink-secondary)" }}
						>
							{task.description}
						</p>
					)}
				</div>

				<div className="flex flex-col gap-3">
					<Select
						id="pane-task-status"
						label={m.task_status_label()}
						value={task.status}
						onChange={(e) => void onMoveTaskStatus(task, e.target.value as TaskStatus)}
					>
						{ALL_STATUSES.map((s) => (
							<option key={s} value={s}>
								{statusLabel(s)}
							</option>
						))}
					</Select>
					<Select
						id="pane-task-assignee"
						label={m.workspace_filter_assignee()}
						value={task.assigneeId ?? ""}
						onChange={(e) => void onReassignTask(task, e.target.value || null)}
					>
						<option value="">{m.common_none()}</option>
						{users.map((u) => (
							<option key={u.id} value={u.id}>
								{u.name}
							</option>
						))}
					</Select>
				</div>

				<div
					className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border p-3 text-[12.5px]"
					style={{
						backgroundColor: "var(--bg-canvas)",
						borderColor: "var(--border-hairline)",
					}}
				>
					<span className="font-mono tabular-nums" style={{ color: "var(--ink-secondary)" }}>
						{m.task_hours_label({ hours: task.estimatedHours })}
					</span>
					<span className="font-mono tabular-nums" style={{ color: "var(--ink-secondary)" }}>
						{task.dueDate
							? m.task_due_label({ date: formatDate(`${task.dueDate}T00:00:00Z`, locale) })
							: m.task_no_due()}
					</span>
				</div>

				<Button variant="secondary" onClick={() => onEditTask(task)}>
					{m.common_edit()}
				</Button>
			</div>
		);
	}

	if (target.kind === "member") {
		const member = workload?.members.find((mem) => mem.userId === target.userId);
		if (!member) {
			return (
				<p className="text-[13px]" style={{ color: "var(--ink-muted)" }}>
					{m.workspace_empty_team()}
				</p>
			);
		}
		const assignedTasks = tasks.filter(
			(t) => t.assigneeId === member.userId && t.status !== "done" && t.status !== "cancelled",
		);
		return (
			<div className="flex flex-col gap-4">
				<div className="flex items-center justify-between gap-3">
					<div className="flex min-w-0 items-center gap-3">
						<span
							className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border font-mono text-[13px] font-medium"
							style={{
								backgroundColor: "var(--bg-canvas)",
								borderColor: "var(--border-hairline)",
							}}
						>
							{member.user.avatarInitials}
						</span>
						<div className="min-w-0">
							<h3 className="truncate text-[15px] font-medium">{member.user.name}</h3>
							<p className="truncate text-[12.5px]" style={{ color: "var(--ink-secondary)" }}>
								{member.user.role}
							</p>
						</div>
					</div>
					<Badge
						tone={
							member.band === "critical"
								? "danger"
								: member.band === "overloaded"
									? "warn"
									: member.band === "available"
										? "safe"
										: "neutral"
						}
						mono
					>
						{formatPercent(member.workloadPct, locale)}
					</Badge>
				</div>

				<div className="flex flex-wrap gap-2">
					<Badge tone="neutral" mono>
						{m.team_active_hours({
							active: member.activeHours,
							capacity: member.weeklyCapacityHours,
						})}
					</Badge>
					{member.overdueCount > 0 && (
						<Badge tone="warn" mono>
							{m.team_overdue_count({ count: member.overdueCount })}
						</Badge>
					)}
				</div>

				<div className="flex flex-col gap-2">
					{assignedTasks.map((t) => (
						<button
							key={t.id}
							type="button"
							onClick={() => onInspectTask(t.id)}
							className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[8px] border px-3 py-2 text-left transition-[background-color] duration-150 hover:bg-[var(--bg-surface-hover)]"
							style={{
								backgroundColor: "var(--bg-canvas)",
								borderColor: "var(--border-hairline)",
							}}
						>
							<span className="min-w-0 flex-1 truncate text-[13px]">
								<span className="mr-2 font-mono text-[12px]" style={{ color: "var(--ink-muted)" }}>
									{t.key}
								</span>
								{t.title}
							</span>
							{t.isOverdue && (
								<Badge tone="danger" mono>
									{m.task_overdue_days({ days: t.daysOverdue })}
								</Badge>
							)}
						</button>
					))}
				</div>

				<Button variant="secondary" onClick={() => onEditMember(member.user)}>
					{m.common_edit()}
				</Button>
			</div>
		);
	}

	// Quick workspace overview
	const overdue = tasks.filter((t) => t.isOverdue).slice(0, 6);
	return (
		<div className="flex flex-col gap-3">
			<div className="grid grid-cols-2 gap-2">
				<div
					className="rounded-[8px] border p-3"
					style={{ backgroundColor: "var(--bg-canvas)", borderColor: "var(--border-hairline)" }}
				>
					<span className="block text-[12px]" style={{ color: "var(--ink-muted)" }}>
						{m.workspace_kpi_active()}
					</span>
					<span className="font-mono text-[18px] font-medium tabular-nums">
						{workload?.summary.totalActiveTasks ?? 0}
					</span>
				</div>
				<div
					className="rounded-[8px] border p-3"
					style={{ backgroundColor: "var(--bg-canvas)", borderColor: "var(--border-hairline)" }}
				>
					<span className="block text-[12px]" style={{ color: "var(--ink-muted)" }}>
						{m.workspace_kpi_overdue()}
					</span>
					<span
						className="font-mono text-[18px] font-medium tabular-nums"
						style={{ color: "var(--status-danger)" }}
					>
						{workload?.summary.totalOverdue ?? 0}
					</span>
				</div>
			</div>
			<div className="flex flex-col gap-2">
				{overdue.map((t) => (
					<button
						key={t.id}
						type="button"
						onClick={() => onInspectTask(t.id)}
						className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[8px] border px-3 py-2 text-left transition-[background-color] duration-150 hover:bg-[var(--bg-surface-hover)]"
						style={{
							backgroundColor: "var(--bg-canvas)",
							borderColor: "var(--border-hairline)",
						}}
					>
						<span className="min-w-0 truncate text-[13px]">
							<span
								className="mr-2 font-mono text-[12px]"
								style={{ color: "var(--status-danger)" }}
							>
								{t.key}
							</span>
							{t.title}
						</span>
						<Badge tone="danger" mono>
							{m.task_overdue_days({ days: t.daysOverdue })}
						</Badge>
					</button>
				))}
			</div>
		</div>
	);
}
