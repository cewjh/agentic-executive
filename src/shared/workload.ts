import { DEFAULT_TASK_ESTIMATED_HOURS } from "./constants";
import type {
	MemberWorkload,
	TaskPriority,
	TaskStatus,
	WorkloadBand,
	WorkspaceTaskSummary,
} from "./types";

const MS_PER_DAY = 86_400_000;

export function getTodayUtcISO(now: Date = new Date()): string {
	return now.toISOString().slice(0, 10);
}

function parseUtcDateMs(isoDate: string): number {
	const [y = 0, m = 1, d = 1] = isoDate.slice(0, 10).split("-").map(Number);
	return Date.UTC(y, m - 1, d);
}

function isActiveStatus(status: TaskStatus): boolean {
	return status !== "done" && status !== "cancelled";
}

export function isTaskOverdue(
	task: { dueDate: string | null; status: TaskStatus },
	todayISO: string = getTodayUtcISO(),
): boolean {
	if (task.dueDate === null) return false;
	if (!isActiveStatus(task.status)) return false;
	return task.dueDate.slice(0, 10) < todayISO.slice(0, 10);
}

export function getDaysOverdue(
	task: { dueDate: string | null; status: TaskStatus },
	todayISO: string = getTodayUtcISO(),
): number {
	if (!isTaskOverdue(task, todayISO) || task.dueDate === null) return 0;
	const diff = parseUtcDateMs(todayISO) - parseUtcDateMs(task.dueDate);
	return Math.max(0, Math.round(diff / MS_PER_DAY));
}

export function getWorkloadBand(pct: number): WorkloadBand {
	if (pct > 110) return "critical";
	if (pct >= 100) return "overloaded";
	if (pct >= 75) return "near_capacity";
	return "available";
}

export interface TaskWorkloadInput {
	assigneeId: string | null;
	status: TaskStatus;
	priority: TaskPriority;
	estimatedHours?: number | null;
	dueDate: string | null;
	recordState?: "active" | "deleted";
}

export function computeMemberWorkload(
	user: { id: string; weeklyCapacityHours: number },
	tasks: readonly TaskWorkloadInput[],
	todayISO: string = getTodayUtcISO(),
): MemberWorkload {
	const safeCapacity = Number.isFinite(user.weeklyCapacityHours)
		? Math.max(1, user.weeklyCapacityHours)
		: 1;
	let activeHours = 0;
	let activeTaskCount = 0;
	let overdueCount = 0;
	let overdueP0Count = 0;

	for (const task of tasks) {
		if (task.recordState === "deleted") continue;
		if (task.assigneeId !== user.id) continue;
		if (!isActiveStatus(task.status)) continue;

		activeTaskCount += 1;
		activeHours += task.estimatedHours ?? DEFAULT_TASK_ESTIMATED_HOURS;

		if (isTaskOverdue(task, todayISO)) {
			overdueCount += 1;
			if (task.priority === "p0") {
				overdueP0Count += 1;
			}
		}
	}

	const workloadPct = Math.round((activeHours / safeCapacity) * 100);
	return {
		userId: user.id,
		weeklyCapacityHours: safeCapacity,
		activeHours,
		activeTaskCount,
		overdueCount,
		overdueP0Count,
		workloadPct,
		band: getWorkloadBand(workloadPct),
	};
}

export function computeTaskSummary(
	tasks: readonly TaskWorkloadInput[],
	todayISO: string = getTodayUtcISO(),
): WorkspaceTaskSummary {
	const byStatus: Record<TaskStatus, number> = {
		backlog: 0,
		todo: 0,
		in_progress: 0,
		in_review: 0,
		done: 0,
		cancelled: 0,
	};
	const byPriority: Record<TaskPriority, number> = {
		p0: 0,
		p1: 0,
		p2: 0,
		p3: 0,
	};

	let totalTasks = 0;
	let activeTasks = 0;
	let overdueCount = 0;
	let overdueP0Count = 0;
	let totalEstimatedHours = 0;

	for (const task of tasks) {
		if (task.recordState === "deleted") continue;
		totalTasks += 1;
		byStatus[task.status] += 1;
		byPriority[task.priority] += 1;

		if (!isActiveStatus(task.status)) continue;
		activeTasks += 1;
		totalEstimatedHours += task.estimatedHours ?? DEFAULT_TASK_ESTIMATED_HOURS;

		if (isTaskOverdue(task, todayISO)) {
			overdueCount += 1;
			if (task.priority === "p0") {
				overdueP0Count += 1;
			}
		}
	}

	return {
		totalTasks,
		activeTasks,
		overdueCount,
		overdueP0Count,
		totalEstimatedHours,
		byStatus,
		byPriority,
	};
}
