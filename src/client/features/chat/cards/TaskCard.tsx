import { ArrowUpRight } from "@phosphor-icons/react";
import type { TaskWithDerived } from "../../../../shared/types";
import { Badge, Button } from "../../../components/ui";
import * as m from "../../../paraglide/messages.js";
import { statusLabel } from "../../workspace/TaskEditorDialog";

export interface TaskCardProps {
	task: TaskWithDerived;
	onInspect: (taskId: string) => void;
}

export function TaskCard({ task, onInspect }: TaskCardProps) {
	const priorityTone =
		task.priority === "p0" ? "danger" : task.priority === "p1" ? "warn" : "neutral";

	return (
		<article
			className="flex items-center justify-between gap-3 rounded-[10px] border px-3.5 py-2.5"
			style={{
				backgroundColor: "var(--bg-surface)",
				borderColor: "var(--border-hairline)",
			}}
		>
			<div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
				<span
					className="font-mono text-[12px] tabular-nums"
					style={{ color: task.isOverdue ? "var(--status-danger)" : "var(--ink-secondary)" }}
				>
					{task.key}
				</span>
				<span
					className="min-w-0 truncate text-[13.5px] font-medium"
					style={{ color: "var(--ink-primary)" }}
				>
					{task.title}
				</span>
				<Badge tone={priorityTone}>{task.priority.toLocaleUpperCase("en-US")}</Badge>
				<Badge tone="neutral">{statusLabel(task.status)}</Badge>
				{task.isOverdue && (
					<Badge tone="danger" mono>
						{m.task_overdue_days({ days: task.daysOverdue })}
					</Badge>
				)}
			</div>
			<Button size="sm" variant="ghost" onClick={() => onInspect(task.id)}>
				{m.chat_card_inspect()}
				<ArrowUpRight size={13} weight="regular" aria-hidden="true" />
			</Button>
		</article>
	);
}
