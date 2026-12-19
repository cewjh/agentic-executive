import { PencilSimple, Trash } from "@phosphor-icons/react";
import { formatDate } from "../../../shared/i18n/format";
import type { TaskStatus, TaskWithDerived, User } from "../../../shared/types";
import { Badge } from "../../components/ui";
import * as m from "../../paraglide/messages.js";
import { useLocale } from "../../providers/LocaleProvider";
import { priorityLabel, statusLabel } from "./TaskEditorDialog";

export interface TasksListProps {
	tasks: readonly TaskWithDerived[];
	usersById: ReadonlyMap<string, User>;
	onInspect: (taskId: string) => void;
	onMoveStatus: (task: TaskWithDerived, nextStatus: TaskStatus) => Promise<void>;
	onEdit: (task: TaskWithDerived) => void;
	onDelete: (task: TaskWithDerived) => Promise<void>;
}

const ALL_STATUSES: readonly TaskStatus[] = [
	"backlog",
	"todo",
	"in_progress",
	"in_review",
	"done",
	"cancelled",
];

export function TasksList({
	tasks,
	usersById,
	onInspect,
	onMoveStatus,
	onEdit,
	onDelete,
}: TasksListProps) {
	const { locale } = useLocale();

	return (
		<div
			className="overflow-x-auto rounded-[10px] border"
			style={{
				backgroundColor: "var(--bg-surface)",
				borderColor: "var(--border-hairline)",
			}}
		>
			<table className="w-full min-w-[740px] border-collapse text-left text-[13.5px]">
				<thead>
					<tr
						className="border-b text-[12px] font-medium"
						style={{
							borderColor: "var(--border-hairline)",
							color: "var(--ink-muted)",
							backgroundColor: "var(--bg-rail)",
						}}
					>
						<th className="px-3.5 py-2.5 font-medium">{m.task_key_label()}</th>
						<th className="px-3.5 py-2.5 font-medium">{m.task_title_label()}</th>
						<th className="px-3.5 py-2.5 font-medium">{m.task_status_label()}</th>
						<th className="px-3.5 py-2.5 font-medium">{m.task_priority_label()}</th>
						<th className="px-3.5 py-2.5 font-medium">{m.workspace_filter_assignee()}</th>
						<th className="px-3.5 py-2.5 font-medium">{m.task_hours_input_label()}</th>
						<th className="px-3.5 py-2.5 font-medium">{m.task_due_input_label()}</th>
						<th className="px-3.5 py-2.5 text-right font-medium">{m.common_edit()}</th>
					</tr>
				</thead>
				<tbody>
					{tasks.map((task) => {
						const assignee = task.assigneeId ? usersById.get(task.assigneeId) : undefined;
						return (
							<tr
								key={task.id}
								className="border-b transition-[background-color] duration-150 last:border-b-0 hover:bg-[var(--bg-surface-hover)]"
								style={{ borderColor: "var(--border-hairline)" }}
							>
								<td className="px-3.5 py-2.5 font-mono text-[12px]">
									<span
										style={{ color: task.isOverdue ? "var(--status-danger)" : "var(--ink-muted)" }}
									>
										{task.key}
									</span>
								</td>
								<td className="max-w-[280px] px-3.5 py-2.5">
									<button
										type="button"
										onClick={() => onInspect(task.id)}
										className="cursor-pointer truncate rounded-[4px] border-0 bg-transparent p-0 text-left font-medium hover:underline"
										style={{ color: "var(--ink-primary)" }}
									>
										{task.title}
									</button>
								</td>
								<td className="px-3.5 py-2.5">
									<select
										aria-label={`${m.task_move_status()}: ${task.key}`}
										value={task.status}
										onChange={(e) => {
											const next = e.target.value as TaskStatus;
											if (next !== task.status) void onMoveStatus(task, next);
										}}
										className="h-7 rounded-[6px] border px-2 text-[12px]"
										style={{
											backgroundColor: "var(--bg-canvas)",
											borderColor: "var(--border-hairline)",
											color: "var(--ink-primary)",
										}}
									>
										{ALL_STATUSES.map((s) => (
											<option key={s} value={s}>
												{statusLabel(s)}
											</option>
										))}
									</select>
								</td>
								<td className="px-3.5 py-2.5">
									<Badge
										tone={
											task.priority === "p0"
												? "danger"
												: task.priority === "p1"
													? "warn"
													: "neutral"
										}
									>
										{priorityLabel(task.priority)}
									</Badge>
								</td>
								<td className="px-3.5 py-2.5" style={{ color: "var(--ink-secondary)" }}>
									{assignee?.name ?? m.common_none()}
								</td>
								<td
									className="px-3.5 py-2.5 font-mono text-[12.5px] tabular-nums"
									style={{ color: "var(--ink-secondary)" }}
								>
									{m.task_hours_label({ hours: task.estimatedHours })}
								</td>
								<td className="px-3.5 py-2.5">
									{task.dueDate ? (
										<span className="inline-flex items-center gap-1.5">
											<span className="font-mono text-[12px] tabular-nums">
												{formatDate(`${task.dueDate}T00:00:00Z`, locale)}
											</span>
											{task.isOverdue && (
												<Badge tone="danger" mono>
													{m.task_overdue_days({ days: task.daysOverdue })}
												</Badge>
											)}
										</span>
									) : (
										<span className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
											{m.task_no_due()}
										</span>
									)}
								</td>
								<td className="px-3.5 py-2.5">
									<div className="flex items-center justify-end gap-1">
										<button
											type="button"
											aria-label={`${m.common_edit()}: ${task.key}`}
											onClick={() => onEdit(task)}
											className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] transition-[background-color] duration-150 hover:bg-[var(--bg-surface-active)]"
											style={{ color: "var(--ink-secondary)" }}
										>
											<PencilSimple size={14} weight="regular" aria-hidden="true" />
										</button>
										<button
											type="button"
											aria-label={`${m.common_delete()}: ${task.key}`}
											onClick={() => void onDelete(task)}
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
	);
}
