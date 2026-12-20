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

	it("classifies single reversible writes as Tier 1 approved", async () => {
		expect((await evaluateToolHitlPolicy("workspace_upsert_task", { title: "Fix" })).tier).toBe(1);
		expect((await evaluateToolHitlPolicy("kb_save_memory", { content: "Rule" })).decision).toBe(
			"approved",
		);
		expect(
			(await evaluateToolHitlPolicy("kb_delete_item", { itemType: "memory", id: "m1" })).decision,
		).toBe("approved");
		expect(
			(await evaluateToolHitlPolicy("workspace_manage_member", { action: "update" })).decision,
		).toBe("approved");
	});

	it("requires Tier 2 approval for bulk reassign and Tier 3 approval for member removal & doc delete", async () => {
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
