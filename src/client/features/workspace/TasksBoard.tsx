import { PencilSimple, Trash } from "@phosphor-icons/react";
import { useState } from "react";
import type { TaskStatus, TaskWithDerived, User } from "../../../shared/types";
import { Badge } from "../../components/ui";
import * as m from "../../paraglide/messages.js";
import { priorityLabel, statusLabel } from "./TaskEditorDialog";

export interface TasksBoardProps {
	tasks: readonly TaskWithDerived[];
	usersById: ReadonlyMap<string, User>;
	onInspect: (taskId: string) => void;
	onMoveStatus: (task: TaskWithDerived, nextStatus: TaskStatus) => Promise<void>;
	onEdit: (task: TaskWithDerived) => void;
	onDelete: (task: TaskWithDerived) => Promise<void>;
}

const BOARD_COLUMNS: readonly TaskStatus[] = [
	"backlog",
	"todo",
	"in_progress",
	"in_review",
	"done",
];

function priorityTone(priority: TaskWithDerived["priority"]) {
	if (priority === "p0") return "danger" as const;
	if (priority === "p1") return "warn" as const;
	return "neutral" as const;
}

export function TasksBoard({
	tasks,
	usersById,
	onInspect,
	onMoveStatus,
	onEdit,
	onDelete,
}: TasksBoardProps) {
	const [dragOverCol, setDragOverCol] = useState<TaskStatus | null>(null);

	const handleDrop = (e: React.DragEvent<HTMLElement>, col: TaskStatus) => {
		e.preventDefault();
		setDragOverCol(null);
		const taskId = e.dataTransfer.getData("text/plain");
		const task = tasks.find((t) => t.id === taskId);
		if (task && task.status !== col) {
			void onMoveStatus(task, col);
		}
	};

	return (
		<div className="flex gap-3 overflow-x-auto pb-2">
			{BOARD_COLUMNS.map((col) => {
				const colTasks = tasks.filter((t) => t.status === col);
				const isOver = dragOverCol === col;
				return (
					<section
						key={col}
						aria-label={statusLabel(col)}
						onDragOver={(e) => {
							e.preventDefault();
							setDragOverCol(col);
						}}
						onDragLeave={() => setDragOverCol((curr) => (curr === col ? null : curr))}
						onDrop={(e) => handleDrop(e, col)}
						className="flex w-[284px] shrink-0 flex-col gap-2.5 rounded-[10px] border p-2.5 transition-[border-color,background-color] duration-150"
						style={{
							backgroundColor: isOver ? "var(--bg-surface-active)" : "var(--bg-rail)",
							borderColor: isOver ? "var(--accent-primary)" : "var(--border-hairline)",
						}}
					>
						<div className="flex items-center justify-between px-1 py-0.5">
							<h3
								className="text-[13px] font-medium tracking-[-0.01em]"
								style={{ color: "var(--ink-primary)" }}
							>
								{statusLabel(col)}
							</h3>
							<span
								className="font-mono text-[12px] tabular-nums"
								style={{ color: "var(--ink-muted)" }}
							>
								{colTasks.length}
							</span>
						</div>

						<div className="flex flex-col gap-2">
							{colTasks.map((task) => {
								const assignee = task.assigneeId ? usersById.get(task.assigneeId) : undefined;
								return (
									<article
										key={task.id}
										draggable
										onDragStart={(e) => e.dataTransfer.setData("text/plain", task.id)}
										className="flex flex-col gap-2 rounded-[10px] border p-3 transition-[border-color,background-color] duration-150 hover:border-[var(--border-strong)]"
										style={{
											backgroundColor: "var(--bg-surface)",
											borderColor: "var(--border-hairline)",
										}}
									>
										<div className="flex items-center justify-between gap-2">
											<span
												className="font-mono text-[12px]"
												style={{
													color: task.isOverdue ? "var(--status-danger)" : "var(--ink-muted)",
												}}
											>
												{task.key}
											</span>
											<div className="flex items-center gap-1">
												<Badge tone={priorityTone(task.priority)}>
													{priorityLabel(task.priority)}
												</Badge>
											</div>
										</div>

										<button
											type="button"
											onClick={() => onInspect(task.id)}
											className="min-w-0 cursor-pointer break-words rounded-[4px] border-0 bg-transparent p-0 text-left text-[13.5px] font-medium leading-snug hover:underline"
											style={{ color: "var(--ink-primary)" }}
										>
											{task.title}
										</button>

										<div className="flex flex-wrap items-center gap-1.5 text-[12px]">
											{task.isOverdue && (
												<Badge tone="danger" mono>
													{m.task_overdue_days({ days: task.daysOverdue })}
												</Badge>
											)}
											<span
												className="font-mono tabular-nums"
												style={{ color: "var(--ink-muted)" }}
											>
												{m.task_hours_label({ hours: task.estimatedHours })}
											</span>
											{assignee && (
												<span className="truncate" style={{ color: "var(--ink-secondary)" }}>
													· {assignee.name}
												</span>
											)}
										</div>

										{/* Keyboard-accessible move menu + edit/delete */}
										<div
											className="flex items-center justify-between gap-1.5 border-t pt-2"
											style={{ borderColor: "var(--border-hairline)" }}
										>
											<select
												aria-label={`${m.task_move_status()}: ${task.key}`}
												value={task.status}
												onChange={(e) => {
													const next = e.target.value as TaskStatus;
													if (next !== task.status) void onMoveStatus(task, next);
												}}
												className="h-7 min-w-0 flex-1 rounded-[6px] border px-1.5 text-[12px]"
												style={{
													backgroundColor: "var(--bg-canvas)",
													borderColor: "var(--border-hairline)",
													color: "var(--ink-secondary)",
												}}
											>
												{BOARD_COLUMNS.map((s) => (
													<option key={s} value={s}>
														{statusLabel(s)}
													</option>
												))}
											</select>
											<button
												type="button"
												aria-label={`${m.common_edit()}: ${task.key}`}
												onClick={() => onEdit(task)}
												className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] transition-[background-color,color] duration-150 hover:bg-[var(--bg-surface-active)]"
												style={{ color: "var(--ink-secondary)" }}
											>
												<PencilSimple size={14} weight="regular" aria-hidden="true" />
											</button>
											<button
												type="button"
												aria-label={`${m.common_delete()}: ${task.key}`}
												onClick={() => void onDelete(task)}
												className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] transition-[background-color,color] duration-150 hover:bg-[var(--status-danger-soft)] hover:text-[var(--status-danger)]"
												style={{ color: "var(--ink-secondary)" }}
											>
												<Trash size={14} weight="regular" aria-hidden="true" />
											</button>
										</div>
									</article>
								);
							})}
						</div>
					</section>
				);
			})}
		</div>
	);
}
