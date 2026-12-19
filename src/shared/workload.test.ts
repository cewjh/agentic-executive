import { describe, expect, it } from "vitest";
import { computeMemberWorkload, getDaysOverdue, getWorkloadBand, isTaskOverdue } from "./workload";

describe("workload & overdue math", () => {
	const today = "2026-12-19";

	it("marks active tasks with dueDate < today as overdue", () => {
		expect(isTaskOverdue({ dueDate: "2026-12-17", status: "in_progress" }, today)).toBe(true);
		expect(getDaysOverdue({ dueDate: "2026-12-17", status: "in_progress" }, today)).toBe(2);
		expect(isTaskOverdue({ dueDate: "2026-12-19", status: "todo" }, today)).toBe(false);
		expect(isTaskOverdue({ dueDate: "2026-12-20", status: "todo" }, today)).toBe(false);
		expect(isTaskOverdue({ dueDate: null, status: "todo" }, today)).toBe(false);
	});

	it("never marks done or cancelled tasks as overdue", () => {
		expect(isTaskOverdue({ dueDate: "2026-12-01", status: "done" }, today)).toBe(false);
		expect(isTaskOverdue({ dueDate: "2026-12-01", status: "cancelled" }, today)).toBe(false);
		expect(getDaysOverdue({ dueDate: "2026-12-01", status: "done" }, today)).toBe(0);
	});

	it("computes exact workload bands at boundaries", () => {
		expect(getWorkloadBand(0)).toBe("available");
		expect(getWorkloadBand(74)).toBe("available");
		expect(getWorkloadBand(75)).toBe("near_capacity");
		expect(getWorkloadBand(99)).toBe("near_capacity");
		expect(getWorkloadBand(100)).toBe("overloaded");
		expect(getWorkloadBand(110)).toBe("overloaded");
		expect(getWorkloadBand(111)).toBe("critical");
	});

	it("guards against zero capacity and defaults estimatedHours to 4", () => {
		const res = computeMemberWorkload(
			{ id: "u1", weeklyCapacityHours: 0 },
			[{ assigneeId: "u1", status: "todo", priority: "p1", estimatedHours: null, dueDate: null }],
			today,
		);
		expect(res.weeklyCapacityHours).toBe(1);
		expect(res.activeHours).toBe(4);
		expect(res.workloadPct).toBe(400);
		expect(res.band).toBe("critical");
	});

	it("computes Deniz 115% overloaded scenario with 2 overdue P0 tasks", () => {
		const res = computeMemberWorkload(
			{ id: "u-deniz", weeklyCapacityHours: 40 },
			[
				{
					assigneeId: "u-deniz",
					status: "in_progress",
					priority: "p0",
					estimatedHours: 16,
					dueDate: "2026-12-17",
				},
				{
					assigneeId: "u-deniz",
					status: "todo",
					priority: "p0",
					estimatedHours: 14,
					dueDate: "2026-12-18",
				},
				{
					assigneeId: "u-deniz",
					status: "in_review",
					priority: "p1",
					estimatedHours: 16,
					dueDate: "2026-12-22",
				},
				{
					assigneeId: "u-deniz",
					status: "done",
					priority: "p0",
					estimatedHours: 10,
					dueDate: "2026-12-10",
				},
				{
					assigneeId: "u-deniz",
					status: "todo",
					priority: "p0",
					estimatedHours: 8,
					dueDate: "2026-12-10",
					recordState: "deleted",
				},
				{
					assigneeId: "u-elif",
					status: "todo",
					priority: "p1",
					estimatedHours: 20,
					dueDate: "2026-12-25",
				},
			],
			today,
		);
		expect(res.activeHours).toBe(46);
		expect(res.activeTaskCount).toBe(3);
		expect(res.overdueCount).toBe(2);
		expect(res.overdueP0Count).toBe(2);
		expect(res.workloadPct).toBe(115);
		expect(res.band).toBe("critical");
	});
});
