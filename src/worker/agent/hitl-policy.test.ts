import { describe, expect, it, vi } from "vitest";

vi.mock("agents", () => ({
	getAgentByName: vi.fn(),
}));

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

	it("enforces deterministic HITL tiers for schedule_list, schedule_create, and all schedule_manage actions", async () => {
		const listRes = await evaluateToolHitlPolicy("schedule_list", {});
		expect(listRes.tier).toBe(0);
		expect(listRes.decision).toBe("not-applicable");

		const createRes = await evaluateToolHitlPolicy("schedule_create", {
			title: "Morning Briefing",
			prompt: "Summarize overdue P0 tasks.",
			accessMode: "read_only",
			timezone: "Europe/Istanbul",
			locale: "en",
			schedule: { kind: "daily", localTime: "09:00" },
		});
		expect(createRes.tier).toBe(2);
		expect(createRes.decision).toBe("user-approval");
		expect(createRes.reason?.code).toBe("hitl_schedule_create");
		expect(createRes.reason?.params).toEqual({
			title: "Morning Briefing",
			accessMode: "read_only",
			timezone: "Europe/Istanbul",
		});
		const createPreview = createRes.reason?.preview as {
			humanSchedule: string;
			upcomingRuns: string[];
			accessMode: string;
			timezone: string;
		};
		expect(createPreview.accessMode).toBe("read_only");
		expect(createPreview.timezone).toBe("Europe/Istanbul");
		expect(createPreview.humanSchedule).toContain("09:00");
		expect(createPreview.upcomingRuns).toHaveLength(3);

		// Partial/invalid schedule fails gracefully without throwing
		const partialCreate = await evaluateToolHitlPolicy("schedule_create", {
			title: "Incomplete",
			timezone: "Not/A_Zone",
			schedule: { kind: "cron", expression: "bad" },
		});
		expect(partialCreate.tier).toBe(2);
		expect(partialCreate.decision).toBe("user-approval");
		expect(partialCreate.reason?.params.timezone).toBe("UTC");
		const partialPreview = partialCreate.reason?.preview as { upcomingRuns: string[] } | undefined;
		expect(partialPreview?.upcomingRuns).toEqual([]);

		// schedule_manage dry_run -> Tier 0
		const dryRunRes = await evaluateToolHitlPolicy("schedule_manage", {
			action: "dry_run",
			jobId: "sched-1",
		});
		expect(dryRunRes.tier).toBe(0);
		expect(dryRunRes.decision).toBe("not-applicable");

		// schedule_manage pause | resume | run_now -> Tier 1
		for (const action of ["pause", "resume", "run_now"]) {
			const res = await evaluateToolHitlPolicy("schedule_manage", { action, jobId: "sched-1" });
			expect(res.tier).toBe(1);
			expect(res.decision).toBe("not-applicable");
		}

		// Mock D1 row hydration for update and delete
		const mockRow = {
			id: "sched-1",
			workspace_id: "ws-alpha",
			title: "Weekday Ops Brief",
			prompt: "Check team workload.",
			access_mode: "read_only",
			schedule_spec_json: JSON.stringify({ kind: "daily", localTime: "08:30" }),
			timezone: "UTC",
			locale: "en",
			status: "active",
			next_run_at: "2026-12-30T08:30:00.000Z",
			last_run_at: null,
			run_count: 1,
			consecutive_failures: 0,
			last_error_code: null,
			created_at: "2026-12-20T08:00:00.000Z",
			updated_at: "2026-12-20T08:00:00.000Z",
		};
		let boundArgs: unknown[] = [];
		const fakeDb = {
			prepare: () => ({
				bind: (...args: unknown[]) => {
					boundArgs = args;
					return {
						first: async () => (args[0] === "ws-alpha" && args[1] === "sched-1" ? mockRow : null),
					};
				},
			}),
		} as unknown as D1Database;

		const updateRes = await evaluateToolHitlPolicy(
			"schedule_manage",
			{
				action: "update",
				jobId: "sched-1",
				patch: {
					title: "Weekday Ops Brief v2",
					schedule: { kind: "daily", localTime: "10:00" },
					timezone: "Europe/Istanbul",
				},
			},
			{ db: fakeDb, workspaceId: "ws-alpha" },
		);
		expect(boundArgs).toEqual(["ws-alpha", "sched-1"]);
		expect(updateRes.tier).toBe(2);
		expect(updateRes.decision).toBe("user-approval");
		expect(updateRes.reason?.code).toBe("hitl_schedule_update");
		const updatePreview = updateRes.reason?.preview as {
			currentTitle: string;
			title: string;
			humanSchedule: string;
			upcomingRuns: string[];
			timezone: string;
		};
		expect(updatePreview.currentTitle).toBe("Weekday Ops Brief");
		expect(updatePreview.title).toBe("Weekday Ops Brief v2");
		expect(updatePreview.timezone).toBe("Europe/Istanbul");
		expect(updatePreview.humanSchedule).toContain("10:00");
		expect(updatePreview.upcomingRuns).toHaveLength(3);

		const deleteRes = await evaluateToolHitlPolicy(
			"schedule_manage",
			{ action: "delete", jobId: "sched-1" },
			{ db: fakeDb, workspaceId: "ws-alpha" },
		);
		expect(deleteRes.tier).toBe(2);
		expect(deleteRes.decision).toBe("user-approval");
		expect(deleteRes.reason?.code).toBe("hitl_schedule_delete");
		const deletePreview = deleteRes.reason?.preview as {
			currentTitle: string;
			currentAccessMode: string;
		};
		expect(deletePreview.currentTitle).toBe("Weekday Ops Brief");
		expect(deletePreview.currentAccessMode).toBe("read_only");

		// Unknown schedule_manage action fails closed
		const unknownAction = await evaluateToolHitlPolicy("schedule_manage", {
			action: "nuke",
			jobId: "sched-1",
		});
		expect(unknownAction.tier).toBe(2);
		expect(unknownAction.decision).toBe("user-approval");
		expect(unknownAction.reason?.code).toBe("hitl_unknown_tool");
	});

	it("defaults schedule_create timezone/locale from deps and omits upcomingRuns on invalid timezone or paused update", async () => {
		const fakeDb = {
			prepare: () => ({
				bind: () => ({
					first: async () => null,
				}),
			}),
		} as unknown as D1Database;

		const defaultedCreate = await evaluateToolHitlPolicy(
			"schedule_create",
			{
				title: "Sabah Özeti",
				prompt: "Geciken işleri özetle.",
				accessMode: "read_only",
				schedule: { kind: "daily", localTime: "09:00" },
			},
			{ db: fakeDb, workspaceId: "ws-tr", defaultTimeZone: "Europe/Istanbul", locale: "tr" },
		);
		expect(defaultedCreate.reason?.params.timezone).toBe("Europe/Istanbul");
		const defaultedPreview = defaultedCreate.reason?.preview as {
			timezone: string;
			humanSchedule: string;
			upcomingRuns: string[];
		};
		expect(defaultedPreview.timezone).toBe("Europe/Istanbul");
		expect(defaultedPreview.humanSchedule).toContain("Her gün");
		expect(defaultedPreview.humanSchedule).toContain("09:00");
		expect(defaultedPreview.upcomingRuns).toHaveLength(3);

		const invalidTzCreate = await evaluateToolHitlPolicy(
			"schedule_create",
			{
				title: "Bad Zone",
				prompt: "Check tasks.",
				accessMode: "read_only",
				timezone: "Not/A_Zone",
				schedule: { kind: "daily", localTime: "09:00" },
			},
			{ db: fakeDb, workspaceId: "ws-tr", defaultTimeZone: "Europe/Istanbul", locale: "tr" },
		);
		const invalidTzPreview = invalidTzCreate.reason?.preview as {
			humanSchedule: string;
			upcomingRuns: string[];
		};
		expect(invalidTzPreview.upcomingRuns).toEqual([]);
		expect(invalidTzPreview.humanSchedule).toBe("");

		const mockActiveRow = {
			id: "sched-pause",
			workspace_id: "ws-tr",
			title: "Daily Digest",
			prompt: "Digest.",
			access_mode: "read_only",
			schedule_spec_json: JSON.stringify({ kind: "daily", localTime: "09:00" }),
			timezone: "Europe/Istanbul",
			locale: "tr",
			status: "active",
			next_run_at: "2026-12-30T06:00:00.000Z",
			last_run_at: null,
			run_count: 0,
			consecutive_failures: 0,
			last_error_code: null,
			created_at: "2026-12-20T08:00:00.000Z",
			updated_at: "2026-12-20T08:00:00.000Z",
		};
		const activeDb = {
			prepare: () => ({
				bind: () => ({
					first: async () => mockActiveRow,
				}),
			}),
		} as unknown as D1Database;

		const pausedUpdate = await evaluateToolHitlPolicy(
			"schedule_manage",
			{
				action: "update",
				jobId: "sched-pause",
				patch: { status: "paused" },
			},
			{ db: activeDb, workspaceId: "ws-tr", defaultTimeZone: "Europe/Istanbul", locale: "tr" },
		);
		const pausedPreview = pausedUpdate.reason?.preview as { upcomingRuns: string[] };
		expect(pausedPreview.upcomingRuns).toEqual([]);
	});

	it("normalizes delayMinutes and localDateTime tool specs to canonical UTC in schedule_create and schedule_manage(update) previews", async () => {
		vi.useFakeTimers();
		try {
			vi.setSystemTime(new Date("2026-12-29T11:34:00.000Z"));

			const mockRow = {
				id: "sched-once",
				workspace_id: "ws-tr",
				title: "Original Reminder",
				prompt: "Ping me.",
				access_mode: "read_only",
				schedule_spec_json: JSON.stringify({ kind: "daily", localTime: "09:00" }),
				timezone: "Europe/Istanbul",
				locale: "en",
				status: "active",
				next_run_at: "2026-12-30T06:00:00.000Z",
				last_run_at: null,
				run_count: 0,
				consecutive_failures: 0,
				last_error_code: null,
				created_at: "2026-12-20T08:00:00.000Z",
				updated_at: "2026-12-20T08:00:00.000Z",
			};
			const fakeDb = {
				prepare: () => ({
					bind: () => ({
						first: async () => mockRow,
					}),
				}),
			} as unknown as D1Database;

			const createDelay = await evaluateToolHitlPolicy(
				"schedule_create",
				{
					title: "In 20 min",
					prompt: "Summarize tasks.",
					accessMode: "read_only",
					schedule: { kind: "once", delayMinutes: 20 },
				},
				{ db: fakeDb, workspaceId: "ws-tr", defaultTimeZone: "Europe/Istanbul", locale: "tr" },
			);
			const delayPreview = createDelay.reason?.preview as {
				schedule: { kind: string; runAtIso: string };
				humanSchedule: string;
				upcomingRuns: string[];
			};
			expect(delayPreview.schedule).toEqual({
				kind: "once",
				runAtIso: "2026-12-29T11:54:00.000Z",
			});
			expect(delayPreview.humanSchedule).toContain("14:54");
			expect(delayPreview.humanSchedule).not.toContain("17:54");
			expect(delayPreview.upcomingRuns).toEqual(["2026-12-29T11:54:00.000Z"]);

			const createLocal = await evaluateToolHitlPolicy(
				"schedule_create",
				{
					title: "At 14:54 TRT",
					prompt: "Summarize tasks.",
					accessMode: "read_only",
					schedule: { kind: "once", localDateTime: "2026-12-29T14:54" },
				},
				{ db: fakeDb, workspaceId: "ws-tr", defaultTimeZone: "Europe/Istanbul", locale: "tr" },
			);
			const localPreview = createLocal.reason?.preview as {
				schedule: { kind: string; runAtIso: string };
				humanSchedule: string;
				upcomingRuns: string[];
			};
			expect(localPreview.schedule).toEqual({
				kind: "once",
				runAtIso: "2026-12-29T11:54:00.000Z",
			});
			expect(localPreview.humanSchedule).toContain("14:54");
			expect(localPreview.humanSchedule).not.toContain("17:54");
			expect(localPreview.upcomingRuns).toEqual(["2026-12-29T11:54:00.000Z"]);

			const updateLocal = await evaluateToolHitlPolicy(
				"schedule_manage",
				{
					action: "update",
					jobId: "sched-once",
					patch: {
						locale: "tr",
						schedule: { kind: "once", localDateTime: "2026-12-29T14:54" },
					},
				},
				{ db: fakeDb, workspaceId: "ws-tr", defaultTimeZone: "Europe/Istanbul", locale: "tr" },
			);
			const updatePreview = updateLocal.reason?.preview as {
				schedule: { kind: string; runAtIso: string };
				humanSchedule: string;
				upcomingRuns: string[];
			};
			expect(updatePreview.schedule).toEqual({
				kind: "once",
				runAtIso: "2026-12-29T11:54:00.000Z",
			});
			expect(updatePreview.humanSchedule).toContain("14:54");
			expect(updatePreview.humanSchedule).not.toContain("17:54");
			expect(updatePreview.upcomingRuns).toEqual(["2026-12-29T11:54:00.000Z"]);

			// Verify English 12-hour format also resolves to 2:54 PM TRT (not 5:54 PM)
			const createLocalEn = await evaluateToolHitlPolicy(
				"schedule_create",
				{
					title: "At 14:54 TRT EN",
					prompt: "Summarize tasks.",
					accessMode: "read_only",
					schedule: { kind: "once", localDateTime: "2026-12-29T14:54" },
				},
				{ db: fakeDb, workspaceId: "ws-tr", defaultTimeZone: "Europe/Istanbul", locale: "en" },
			);
			const localPreviewEn = createLocalEn.reason?.preview as { humanSchedule: string };
			expect(localPreviewEn.humanSchedule).toContain("2:54 PM");
			expect(localPreviewEn.humanSchedule).not.toContain("5:54 PM");

			const invalidDateCreate = await evaluateToolHitlPolicy(
				"schedule_create",
				{
					title: "Impossible Date",
					prompt: "Ping.",
					accessMode: "read_only",
					schedule: { kind: "once", localDateTime: "2026-02-30T14:30" },
				},
				{ db: fakeDb, workspaceId: "ws-tr", defaultTimeZone: "Europe/Istanbul", locale: "en" },
			);
			const invalidCreatePreview = invalidDateCreate.reason?.preview as {
				humanSchedule: string;
				upcomingRuns: string[];
			};
			expect(invalidCreatePreview.humanSchedule).toBe("");
			expect(invalidCreatePreview.upcomingRuns).toEqual([]);

			const invalidDateUpdate = await evaluateToolHitlPolicy(
				"schedule_manage",
				{
					action: "update",
					jobId: "sched-once",
					patch: {
						schedule: { kind: "once", localDateTime: "2026-02-30T14:30" },
					},
				},
				{ db: fakeDb, workspaceId: "ws-tr", defaultTimeZone: "Europe/Istanbul", locale: "en" },
			);
			const invalidUpdatePreview = invalidDateUpdate.reason?.preview as {
				humanSchedule: string;
				upcomingRuns: string[];
			};
			expect(invalidUpdatePreview.humanSchedule).toBe("");
			expect(invalidUpdatePreview.upcomingRuns).toEqual([]);
		} finally {
			vi.useRealTimers();
		}
	});
});
