import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import type { TaskPriority, TaskStatus, TaskWithDerived, User } from "../../../shared/types";
import { Button, Dialog, Input, Select, Textarea } from "../../components/ui";
import type { CreateTaskPayload } from "../../lib/api";
import * as m from "../../paraglide/messages.js";

export interface TaskEditorDialogProps {
	open: boolean;
	task: TaskWithDerived | null;
	users: readonly User[];
	onClose: () => void;
	onSubmit: (payload: CreateTaskPayload, taskId?: string) => Promise<void>;
}

const STATUSES: readonly TaskStatus[] = [
	"backlog",
	"todo",
	"in_progress",
	"in_review",
	"done",
	"cancelled",
];
const PRIORITIES: readonly TaskPriority[] = ["p0", "p1", "p2", "p3"];

export function statusLabel(status: TaskStatus): string {
	switch (status) {
		case "backlog":
			return m.status_backlog();
		case "todo":
			return m.status_todo();
		case "in_progress":
			return m.status_in_progress();
		case "in_review":
			return m.status_in_review();
		case "done":
			return m.status_done();
		case "cancelled":
			return m.status_cancelled();
	}
}

export function priorityLabel(priority: TaskPriority): string {
	switch (priority) {
		case "p0":
			return m.priority_p0();
		case "p1":
			return m.priority_p1();
		case "p2":
			return m.priority_p2();
		case "p3":
			return m.priority_p3();
	}
}

export function TaskEditorDialog({ open, task, users, onClose, onSubmit }: TaskEditorDialogProps) {
	const idPrefix = useId();
	const [title, setTitle] = useState("");
	const [description, setDescription] = useState("");
	const [status, setStatus] = useState<TaskStatus>("todo");
	const [priority, setPriority] = useState<TaskPriority>("p2");
	const [assigneeId, setAssigneeId] = useState<string>("");
	const [estimatedHours, setEstimatedHours] = useState("4");
	const [dueDate, setDueDate] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const defaultAssigneeRef = useRef<string>("");
	defaultAssigneeRef.current = users[0]?.id ?? "";

	useEffect(() => {
		if (!open) return;
		setError(null);
		if (task) {
			setTitle(task.title);
			setDescription(task.description);
			setStatus(task.status);
			setPriority(task.priority);
			setAssigneeId(task.assigneeId ?? "");
			setEstimatedHours(String(task.estimatedHours));
			setDueDate(task.dueDate ?? "");
		} else {
			setTitle("");
			setDescription("");
			setStatus("todo");
			setPriority("p2");
			setAssigneeId(defaultAssigneeRef.current);
			setEstimatedHours("4");
			setDueDate("");
		}
	}, [open, task]);

	const handleSubmit = async (e: FormEvent) => {
		e.preventDefault();
		if (!title.trim()) return;
		setError(null);
		setSaving(true);
		try {
			const hrs = Number.parseFloat(estimatedHours);
			await onSubmit(
				{
					title: title.trim(),
					description: description.trim(),
					status,
					priority,
					assigneeId: assigneeId || null,
					estimatedHours: Number.isFinite(hrs) && hrs >= 0 ? hrs : 4,
					dueDate: dueDate || null,
				},
				task?.id,
			);
			onClose();
		} catch {
			setError(m.common_error_generic());
		} finally {
			setSaving(false);
		}
	};

	return (
		<Dialog
			open={open}
			onClose={onClose}
			title={task ? m.task_edit_title() : m.task_create_title()}
			closeLabel={m.common_close()}
		>
			<form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3.5">
				<Input
					id={`${idPrefix}-title`}
					label={m.task_title_label()}
					value={title}
					onChange={(e) => setTitle(e.target.value)}
					error={error ?? undefined}
					required
					maxLength={200}
				/>
				<Textarea
					id={`${idPrefix}-desc`}
					label={m.task_description_label()}
					value={description}
					onChange={(e) => setDescription(e.target.value)}
				/>
				<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
					<Select
						id={`${idPrefix}-status`}
						label={m.task_status_label()}
						value={status}
						onChange={(e) => setStatus(e.target.value as TaskStatus)}
					>
						{STATUSES.map((s) => (
							<option key={s} value={s}>
								{statusLabel(s)}
							</option>
						))}
					</Select>
					<Select
						id={`${idPrefix}-priority`}
						label={m.task_priority_label()}
						value={priority}
						onChange={(e) => setPriority(e.target.value as TaskPriority)}
					>
						{PRIORITIES.map((p) => (
							<option key={p} value={p}>
								{priorityLabel(p)}
							</option>
						))}
					</Select>
				</div>
				<div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
					<Select
						id={`${idPrefix}-assignee`}
						label={m.workspace_filter_assignee()}
						value={assigneeId}
						onChange={(e) => setAssigneeId(e.target.value)}
					>
						<option value="">{m.common_none()}</option>
						{users.map((u) => (
							<option key={u.id} value={u.id}>
								{u.name}
							</option>
						))}
					</Select>
					<Input
						id={`${idPrefix}-hours`}
						type="number"
						min={0}
						max={1000}
						step="0.5"
						label={m.task_hours_input_label()}
						value={estimatedHours}
						onChange={(e) => setEstimatedHours(e.target.value)}
					/>
					<Input
						id={`${idPrefix}-due`}
						type="date"
						label={m.task_due_input_label()}
						value={dueDate}
						onChange={(e) => setDueDate(e.target.value)}
					/>
				</div>
				<div
					className="mt-2 flex items-center justify-end gap-2 border-t pt-3"
					style={{ borderColor: "var(--border-hairline)" }}
				>
					<Button variant="ghost" onClick={onClose}>
						{m.common_cancel()}
					</Button>
					<Button variant="primary" type="submit" disabled={saving || !title.trim()}>
						{task ? m.common_save() : m.common_create()}
					</Button>
				</div>
			</form>
		</Dialog>
	);
}
