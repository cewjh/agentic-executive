import { describe, expect, it } from "vitest";
import {
	createSerialQueue,
	WorkspaceBulkCreateMembersInputSchema,
	WorkspaceBulkRemoveMembersInputSchema,
	WorkspaceBulkUpdateTasksInputSchema,
} from "./workspace-tools";

describe("createSerialQueue", () => {
	it("strictly serializes overlapping async tasks in FIFO order", async () => {
		const enqueue = createSerialQueue();
		const events: string[] = [];

		const p1 = enqueue(async () => {
			events.push("start-1");
			await new Promise((r) => setTimeout(r, 25));
			events.push("end-1");
			return 1;
		});
		const p2 = enqueue(async () => {
			events.push("start-2");
			await new Promise((r) => setTimeout(r, 5));
			events.push("end-2");
			return 2;
		});
		const p3 = enqueue(async () => {
			events.push("start-3");
			events.push("end-3");
			return 3;
		});

		const results = await Promise.all([p1, p2, p3]);
		expect(results).toEqual([1, 2, 3]);
		expect(events).toEqual(["start-1", "end-1", "start-2", "end-2", "start-3", "end-3"]);
	});

	it("continues running subsequent tasks without deadlocking when a task rejects", async () => {
		const enqueue = createSerialQueue();

		const p1 = enqueue(async () => "ok-1");
		const p2 = enqueue(async () => {
			throw new Error("boom");
		});
		const p3 = enqueue(async () => "ok-3");

		expect(await p1).toBe("ok-1");
		await expect(p2).rejects.toThrow("boom");
		expect(await p3).toBe("ok-3");
	});
});

describe("Workspace bulk tool schemas", () => {
	it("validates workspace_bulk_update_tasks for uniform mode, heterogeneous updates[], and rejects empty inputs", () => {
		expect(
			WorkspaceBulkUpdateTasksInputSchema.safeParse({
				taskIds: ["t1", "t2"],
				status: "todo",
			}).success,
		).toBe(true);

		expect(
			WorkspaceBulkUpdateTasksInputSchema.safeParse({
				updates: [
					{ taskId: "t1", status: "in_progress" },
					{ taskId: "t2", status: "done", priority: "p0" },
					{ taskId: "t3", assigneeId: null },
				],
			}).success,
		).toBe(true);

		expect(WorkspaceBulkUpdateTasksInputSchema.safeParse({}).success).toBe(false);
		expect(WorkspaceBulkUpdateTasksInputSchema.safeParse({ taskIds: ["t1"] }).success).toBe(false);
		expect(WorkspaceBulkUpdateTasksInputSchema.safeParse({ updates: [] }).success).toBe(false);
		expect(
			WorkspaceBulkUpdateTasksInputSchema.safeParse({
				updates: [{ taskId: "t1" }],
			}).success,
		).toBe(false);
	});

	it("validates workspace_bulk_create_members batch bounds and rejects invalid or over-cap inputs", () => {
		const validMember = {
			name: "Claire Moreau",
			email: "claire@example.com",
			role: "Backend Engineer",
			department: "Engineering",
		};
		expect(
			WorkspaceBulkCreateMembersInputSchema.safeParse({ members: [validMember] }).success,
		).toBe(true);
		expect(WorkspaceBulkCreateMembersInputSchema.safeParse({ members: [] }).success).toBe(false);
		expect(
			WorkspaceBulkCreateMembersInputSchema.safeParse({
				members: Array.from({ length: 16 }, (_, i) => ({
					...validMember,
					email: `m${i}@example.com`,
				})),
			}).success,
		).toBe(false);
		expect(
			WorkspaceBulkCreateMembersInputSchema.safeParse({
				members: [{ ...validMember, email: "not-an-email" }],
			}).success,
		).toBe(false);
	});

	it("validates workspace_bulk_remove_members bounds and reassignToUserId requirement", () => {
		expect(
			WorkspaceBulkRemoveMembersInputSchema.safeParse({
				userIds: ["u-1", "u-2"],
				mode: "archive_only",
			}).success,
		).toBe(true);
		expect(
			WorkspaceBulkRemoveMembersInputSchema.safeParse({
				userIds: ["u-1", "u-2"],
				mode: "reassign_and_archive",
				reassignToUserId: "u-3",
			}).success,
		).toBe(true);
		expect(
			WorkspaceBulkRemoveMembersInputSchema.safeParse({
				userIds: ["u-1", "u-2"],
				mode: "reassign_and_archive",
			}).success,
		).toBe(false);
		expect(WorkspaceBulkRemoveMembersInputSchema.safeParse({ userIds: [] }).success).toBe(false);
		expect(
			WorkspaceBulkRemoveMembersInputSchema.safeParse({
				userIds: Array.from({ length: 16 }, (_, i) => `u-${i}`),
			}).success,
		).toBe(false);
	});
});
