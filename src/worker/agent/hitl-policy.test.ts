import { describe, expect, it } from "vitest";
import { evaluateToolHitlPolicy } from "./hitl-policy";

describe("Deterministic 4-tier HITL policy", () => {
	it("classifies read/search tools as Tier 0 not-applicable", async () => {
		for (const tool of [
			"workspace_search",
			"workspace_get_member_workload",
			"workspace_delete_preview",
			"kb_search",
			"web_search",
			"render_ui",
		]) {
			const res = await evaluateToolHitlPolicy(tool, {});
			expect(res.tier).toBe(0);
			expect(res.decision).toBe("not-applicable");
		}
	});

	it("classifies single reversible writes as Tier 1 not-applicable", async () => {
		const upsert = await evaluateToolHitlPolicy("workspace_upsert_task", { title: "Fix" });
		expect(upsert.tier).toBe(1);
		expect(upsert.decision).toBe("not-applicable");

		const saveMem = await evaluateToolHitlPolicy("kb_save_memory", { content: "Rule" });
		expect(saveMem.tier).toBe(1);
		expect(saveMem.decision).toBe("not-applicable");

		const delMem = await evaluateToolHitlPolicy("kb_delete_item", {
			itemType: "memory",
			id: "m1",
		});
		expect(delMem.tier).toBe(1);
		expect(delMem.decision).toBe("not-applicable");

		const updateMember = await evaluateToolHitlPolicy("workspace_manage_member", {
			action: "update",
		});
		expect(updateMember.tier).toBe(1);
		expect(updateMember.decision).toBe("not-applicable");
	});

	it("requires Tier 2 approval for bulk workspace plans and Tier 3 approval for member removal & doc delete", async () => {
		const bulk = await evaluateToolHitlPolicy("workspace_bulk_reassign", {
			taskIds: ["t1", "t2"],
			toAssigneeId: "u-mert",
		});
		expect(bulk.tier).toBe(2);
		expect(bulk.decision).toBe("user-approval");
		expect(bulk.reason?.code).toBe("hitl_bulk_reassign_plan");

		const bulkUpdate = await evaluateToolHitlPolicy("workspace_bulk_update_tasks", {
			taskIds: ["t1", "t2", "t3"],
			status: "todo",
			priority: "p1",
			assigneeId: "u-mert",
		});
		expect(bulkUpdate.tier).toBe(2);
		expect(bulkUpdate.decision).toBe("user-approval");
		expect(bulkUpdate.reason?.code).toBe("hitl_bulk_update_plan");
		expect(bulkUpdate.reason?.params).toEqual({
			count: 3,
			status: "todo",
			priority: "p1",
			assigneeId: "u-mert",
		});

		const bulkUpdateHet = await evaluateToolHitlPolicy("workspace_bulk_update_tasks", {
			updates: [
				{ taskId: "t1", status: "in_progress" },
				{ taskId: "t2", status: "done", priority: "p0" },
			],
		});
		expect(bulkUpdateHet.tier).toBe(2);
		expect(bulkUpdateHet.decision).toBe("user-approval");
		expect(bulkUpdateHet.reason?.code).toBe("hitl_bulk_update_plan");
		expect(bulkUpdateHet.reason?.params).toEqual({
			count: 2,
			heterogeneous: true,
		});
		expect(bulkUpdateHet.reason?.preview).toEqual({
			updates: [
				{ taskId: "t1", status: "in_progress" },
				{ taskId: "t2", status: "done", priority: "p0" },
			],
		});

		const bulkCreate = await evaluateToolHitlPolicy("workspace_bulk_create_tasks", {
			tasks: [
				{ title: "Audit API keys", priority: "p1", status: "todo" },
				{ title: "Update SLA doc", assigneeId: "u-selin" },
			],
		});
		expect(bulkCreate.tier).toBe(2);
		expect(bulkCreate.decision).toBe("user-approval");
		expect(bulkCreate.reason?.code).toBe("hitl_bulk_create_plan");
		expect(bulkCreate.reason?.params).toEqual({ count: 2 });
		expect(bulkCreate.reason?.preview).toEqual({
			tasks: [
				{ title: "Audit API keys", priority: "p1", status: "todo" },
				{ title: "Update SLA doc", assigneeId: "u-selin" },
			],
		});

		const bulkCreateMembers = await evaluateToolHitlPolicy("workspace_bulk_create_members", {
			members: [
				{
					name: "Lucas Bernard",
					email: "lucas@example.com",
					role: "Engineer",
					department: "Engineering",
				},
			],
		});
		expect(bulkCreateMembers.tier).toBe(2);
		expect(bulkCreateMembers.decision).toBe("user-approval");
		expect(bulkCreateMembers.reason?.code).toBe("hitl_bulk_create_members_plan");
		expect(bulkCreateMembers.reason?.params).toEqual({ count: 1 });
		expect(bulkCreateMembers.reason?.preview).toEqual({
			members: [
				{
					name: "Lucas Bernard",
					email: "lucas@example.com",
					role: "Engineer",
					department: "Engineering",
				},
			],
		});

		const bulkRemoveMembers = await evaluateToolHitlPolicy("workspace_bulk_remove_members", {
			userIds: ["u-1", "u-2", "u-1"],
			mode: "archive_only",
		});
		expect(bulkRemoveMembers.tier).toBe(3);
		expect(bulkRemoveMembers.decision).toBe("user-approval");
		expect(bulkRemoveMembers.reason?.code).toBe("hitl_bulk_remove_members_impact");
		expect(bulkRemoveMembers.reason?.params).toEqual({
			count: 2,
			mode: "archive_only",
			activeTaskCount: 0,
			overdueP0Count: 0,
		});

		const removeMember = await evaluateToolHitlPolicy("workspace_manage_member", {
			action: "remove",
			userId: "u-deniz",
			mode: "hard_delete",
		});
		expect(removeMember.tier).toBe(3);
		expect(removeMember.decision).toBe("user-approval");

		const delDoc = await evaluateToolHitlPolicy("kb_delete_item", {
			itemType: "document",
			id: "doc-1",
		});
		expect(delDoc.tier).toBe(3);
		expect(delDoc.decision).toBe("user-approval");
	});

	it("fails closed to user-approval for unknown tool names", async () => {
		const unknown = await evaluateToolHitlPolicy("rogue_tool", {});
		expect(unknown.decision).toBe("user-approval");
	});
});
