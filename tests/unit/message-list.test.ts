import { SPEC_DATA_PART_TYPE } from "@json-render/core";
import type { UIMessage } from "ai";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
	aggregateTier3Impact,
	type PendingApprovalItem,
} from "../../src/client/features/chat/cards/BulkApprovalBar";
import { extractApprovalReason, MessageList } from "../../src/client/features/chat/MessageList";
import { LocaleProvider } from "../../src/client/providers/LocaleProvider";
import { compileRenderUiSpec } from "../../src/shared/genui-catalog";
import type { MemberWorkload, TaskWithDerived, User } from "../../src/shared/types";

const noop = () => {};
const noopAsync = async () => true;

function renderMessages(messages: UIMessage[]): string {
	return renderToStaticMarkup(
		createElement(
			LocaleProvider,
			null,
			createElement(MessageList, {
				messages,
				isStreaming: false,
				liveStatus: null,
				tasks: [],
				users: [],
				memories: [],
				documents: [],
				onApproveTool: noop,
				onUndoAudit: noopAsync,
				onResolveConflict: noopAsync,
				onInspectTask: noop,
				onInspectMember: noop,
				onOpenKnowledge: noop,
				onIngestComplete: noop,
			}),
		),
	);
}

const sampleTasks: TaskWithDerived[] = [
	{
		id: "t-eng-42",
		key: "ENG-42",
		title: "API Auth Migration",
		description: "Cut over session tokens",
		status: "todo",
		priority: "p0",
		assigneeId: "u-deniz",
		estimatedHours: 16,
		dueDate: "2026-12-17",
		recordState: "active",
		createdAt: "2026-12-19T00:00:00Z",
		updatedAt: "2026-12-19T00:00:00Z",
		isOverdue: true,
		daysOverdue: 3,
	},
	{
		id: "t-eng-47",
		key: "ENG-47",
		title: "Billing Webhook Retry",
		description: "Retry invoice webhooks",
		status: "todo",
		priority: "p0",
		assigneeId: "u-deniz",
		estimatedHours: 14,
		dueDate: "2026-12-18",
		recordState: "active",
		createdAt: "2026-12-19T00:00:00Z",
		updatedAt: "2026-12-19T00:00:00Z",
		isOverdue: true,
		daysOverdue: 2,
	},
	{
		id: "t-ops-09",
		key: "OPS-09",
		title: "Vendor SLA Renewal",
		description: "Confirm uptime window",
		status: "todo",
		priority: "p0",
		assigneeId: "u-selin",
		estimatedHours: 15,
		dueDate: "2026-12-20",
		recordState: "active",
		createdAt: "2026-12-19T00:00:00Z",
		updatedAt: "2026-12-19T00:00:00Z",
		isOverdue: false,
		daysOverdue: 0,
	},
	{
		id: "t-eng-39",
		key: "ENG-39",
		title: "Zero-Downtime Schema Rollout",
		description: "Schema rollout checklist",
		status: "todo",
		priority: "p1",
		assigneeId: "u-elif",
		estimatedHours: 8,
		dueDate: "2026-12-14",
		recordState: "active",
		createdAt: "2026-12-19T00:00:00Z",
		updatedAt: "2026-12-19T00:00:00Z",
		isOverdue: true,
		daysOverdue: 6,
	},
];

const sampleWorkloadMember: MemberWorkload & { user: User } = {
	userId: "u-deniz",
	weeklyCapacityHours: 40,
	activeHours: 46,
	activeTaskCount: 3,
	overdueCount: 2,
	overdueP0Count: 2,
	workloadPct: 115,
	band: "critical",
	user: {
		id: "u-deniz",
		name: "Deniz Kaya",
		email: "deniz@example.com",
		role: "Staff Platform Engineer",
		department: "Engineering",
		weeklyCapacityHours: 40,
		avatarInitials: "DK",
		status: "active",
		createdAt: "2026-12-19T00:00:00Z",
		updatedAt: "2026-12-19T00:00:00Z",
	},
};

describe("MessageList GenUI rendering & silent workspace_search regression", () => {
	it("does not dump 4 unsolicited TaskCard boxes on workspace_search and renders json-render chart", () => {
		const msg = {
			id: "m-1",
			role: "assistant",
			parts: [
				{
					type: "tool-workspace_search",
					toolCallId: "call-1",
					state: "output-available",
					input: {},
					output: { tasks: sampleTasks, users: [] },
				},
				{
					type: "text",
					text: "Current task status overview:",
					state: "done",
				},
				{
					type: SPEC_DATA_PART_TYPE,
					data: { type: "patch", patch: { op: "add", path: "/root", value: "c1" } },
				},
				{
					type: SPEC_DATA_PART_TYPE,
					data: {
						type: "patch",
						patch: {
							op: "add",
							path: "/elements/c1",
							value: {
								type: "Card",
								props: { title: "Task Status Chart" },
								children: ["b1"],
							},
						},
					},
				},
				{
					type: SPEC_DATA_PART_TYPE,
					data: {
						type: "patch",
						patch: {
							op: "add",
							path: "/elements/b1",
							value: {
								type: "BarChart",
								props: {
									title: "Status Distribution",
									data: [
										{ label: "Todo", value: 4, tone: "accent" },
										{ label: "Done", value: 1, tone: "safe" },
									],
								},
								children: [],
							},
						},
					},
				},
			],
		} as unknown as UIMessage;

		const html = renderMessages([msg]);

		// Unsolicited task cards must NOT be rendered from workspace_search
		expect(html).not.toContain("API Auth Migration");
		expect(html).not.toContain("Billing Webhook Retry");
		expect(html).not.toContain("Vendor SLA Renewal");
		expect(html).not.toContain("Zero-Downtime Schema Rollout");
		expect(html).not.toContain("ENG-42");

		// ActivityTracePill, prose text, and json-render chart MUST be rendered
		expect(html).toContain('aria-expanded="false"');
		expect(html).toContain("Current task status overview:");
		expect(html).toContain("Task Status Chart");
		expect(html).toContain("Status Distribution");
	});

	it("renders TeamWorkloadCard when no spec exists and suppresses duplicate when spec is present", () => {
		const withoutSpec = {
			id: "m-wl-1",
			role: "assistant",
			parts: [
				{
					type: "tool-workspace_get_member_workload",
					toolCallId: "call-wl-1",
					state: "output-available",
					input: {},
					output: { members: [sampleWorkloadMember] },
				},
			],
		} as unknown as UIMessage;

		const htmlWithoutSpec = renderMessages([withoutSpec]);
		expect(htmlWithoutSpec).toContain("Deniz Kaya");
		expect(htmlWithoutSpec).toContain("115%");

		const withSpec = {
			id: "m-wl-2",
			role: "assistant",
			parts: [
				{
					type: "tool-workspace_get_member_workload",
					toolCallId: "call-wl-2",
					state: "output-available",
					input: {},
					output: { members: [sampleWorkloadMember] },
				},
				{
					type: SPEC_DATA_PART_TYPE,
					data: { type: "patch", patch: { op: "add", path: "/root", value: "wl-card" } },
				},
				{
					type: SPEC_DATA_PART_TYPE,
					data: {
						type: "patch",
						patch: {
							op: "add",
							path: "/elements/wl-card",
							value: {
								type: "BarChart",
								props: {
									title: "Custom Workload Chart",
									unit: "%",
									data: [{ label: "Deniz", value: 115, tone: "danger" }],
								},
								children: [],
							},
						},
					},
				},
			],
		} as unknown as UIMessage;

		const htmlWithSpec = renderMessages([withSpec]);
		expect(htmlWithSpec).toContain("Custom Workload Chart");
		expect(htmlWithSpec).not.toContain("Deniz Kaya");
	});

	it("renders schema-enforced render_ui tool output without unsolicited cards or duplicate workload card", () => {
		const compiledSpec = compileRenderUiSpec({
			title: "Structured Workload Brief",
			metrics: [{ label: "Overloaded", value: "1", tone: "danger" }],
			barCharts: [
				{
					title: "Team Utilization",
					unit: "%",
					data: [{ label: "Deniz", value: 115, tone: "danger" }],
				},
			],
		});

		const msg = {
			id: "m-render-ui",
			role: "assistant",
			parts: [
				{
					type: "tool-workspace_search",
					toolCallId: "call-ws",
					state: "output-available",
					input: {},
					output: { tasks: sampleTasks, users: [] },
				},
				{
					type: "tool-workspace_get_member_workload",
					toolCallId: "call-wl",
					state: "output-available",
					input: {},
					output: { members: [sampleWorkloadMember] },
				},
				{
					type: "tool-render_ui",
					toolCallId: "call-ui",
					state: "output-available",
					input: { title: "Structured Workload Brief" },
					output: { ok: true, rendered: true, spec: compiledSpec },
				},
				{
					type: "text",
					text: "Deniz is overloaded at 115%.",
					state: "done",
				},
			],
		} as unknown as UIMessage;

		const html = renderMessages([msg]);
		expect(html).toContain('aria-expanded="false"');
		expect(html).toContain("Structured Workload Brief");
		expect(html).toContain("Team Utilization");
		expect(html).toContain("Deniz is overloaded at 115%.");
		expect(html).not.toContain("API Auth Migration");
		// Static TeamWorkloadCard is suppressed when render_ui renders the visual brief
		expect(html).not.toContain("Deniz Kaya");
	});

	it("renders PlanPreviewCard for workspace_bulk_create_tasks approval and UndoReceiptBar on completion", () => {
		const approvalMsg = {
			id: "m-bulkc-wait",
			role: "assistant",
			parts: [
				{
					type: "tool-workspace_bulk_create_tasks",
					toolCallId: "call-bc-1",
					state: "approval-requested",
					input: {
						tasks: [
							{ title: "Draft Q1 Roadmap", priority: "p1", status: "todo" },
							{ title: "Rotate Webhook Secret", priority: "p0", estimatedHours: 6 },
						],
					},
					approval: {
						id: "ap-bc-1",
						reason: JSON.stringify({
							tier: 2,
							code: "hitl_bulk_create_plan",
							params: { count: 2 },
						}),
					},
				},
			],
		} as unknown as UIMessage;

		const approvalHtml = renderMessages([approvalMsg]);
		expect(approvalHtml).toContain("Draft Q1 Roadmap");
		expect(approvalHtml).toContain("Rotate Webhook Secret");
		expect(approvalHtml).toContain("Review bulk task creation");
		expect(approvalHtml).toContain("Create 2 new task(s).");

		const doneMsg = {
			id: "m-bulkc-done",
			role: "assistant",
			parts: [
				{
					type: "tool-workspace_bulk_create_tasks",
					toolCallId: "call-bc-2",
					state: "output-available",
					input: {
						tasks: [{ title: "Draft Q1 Roadmap" }, { title: "Rotate Webhook Secret" }],
					},
					output: { createdCount: 2, tasks: [], auditIds: ["a1", "a2"] },
				},
			],
		} as unknown as UIMessage;

		const doneHtml = renderMessages([doneMsg]);
		expect(doneHtml).toContain("Created 2 task(s)");
	});

	it("computes aggregateTier3Impact accurately for zero-impact and high-impact batches", () => {
		const zeroImpact: PendingApprovalItem[] = [
			{
				approvalId: "ap-1",
				toolCallId: "tc-1",
				toolName: "workspace_manage_member",
				tier: 3,
				payload: {
					tier: 3,
					code: "hitl_remove_member_impact",
					params: { activeTaskCount: 0, overdueP0Count: 0, mode: "archive_only" },
					preview: { activeTaskCount: 0, totalEstimatedHours: 0, overdueP0Tasks: [] },
				},
				rawInput: { action: "remove", userId: "u-1", mode: "archive_only" },
			},
			{
				approvalId: "ap-2",
				toolCallId: "tc-2",
				toolName: "workspace_manage_member",
				tier: 3,
				payload: {
					tier: 3,
					code: "hitl_remove_member_impact",
					params: { activeTaskCount: 0, overdueP0Count: 0, mode: "archive_only" },
					preview: { activeTaskCount: 0, totalEstimatedHours: 0, overdueP0Tasks: [] },
				},
				rawInput: { action: "remove", userId: "u-2", mode: "archive_only" },
			},
		];
		expect(aggregateTier3Impact(zeroImpact)).toEqual({
			count: 2,
			totalActiveTasks: 0,
			totalEstimatedHours: 0,
			totalOverdueP0: 0,
			totalDocChunks: 0,
			hasIrreversible: false,
			hasUnknownImpact: false,
			requiresExplicitCheck: false,
		});

		const highImpact: PendingApprovalItem[] = [
			{
				approvalId: "ap-3",
				toolCallId: "tc-3",
				toolName: "workspace_manage_member",
				tier: 3,
				payload: {
					tier: 3,
					code: "hitl_remove_member_impact",
					params: { activeTaskCount: 3, overdueP0Count: 1, mode: "hard_delete" },
					preview: {
						activeTaskCount: 3,
						totalEstimatedHours: 1.2,
						overdueP0Tasks: [{ id: "t-eng-42" }],
					},
				},
				rawInput: { action: "remove", userId: "u-deniz", mode: "hard_delete" },
			},
			{
				approvalId: "ap-3b",
				toolCallId: "tc-3b",
				toolName: "workspace_manage_member",
				tier: 3,
				payload: {
					tier: 3,
					code: "hitl_remove_member_impact",
					params: { activeTaskCount: 1, overdueP0Count: 0, mode: "archive_only" },
					preview: {
						activeTaskCount: 1,
						totalEstimatedHours: 2.4,
						overdueP0Tasks: [],
					},
				},
				rawInput: { action: "remove", userId: "u-mert", mode: "archive_only" },
			},
			{
				approvalId: "ap-4",
				toolCallId: "tc-4",
				toolName: "kb_delete_item",
				tier: 3,
				payload: {
					tier: 3,
					code: "hitl_delete_doc_impact",
					params: { documentId: "doc-1", title: "SLA", chunkCount: 12 },
					preview: { documentId: "doc-1", title: "SLA", chunkCount: 12 },
				},
				rawInput: { itemType: "document", id: "doc-1" },
			},
		];
		expect(aggregateTier3Impact(highImpact)).toEqual({
			count: 3,
			totalActiveTasks: 4,
			totalEstimatedHours: 3.6,
			totalOverdueP0: 1,
			totalDocChunks: 12,
			hasIrreversible: true,
			hasUnknownImpact: false,
			requiresExplicitCheck: true,
		});

		const unknownPreview: PendingApprovalItem[] = [
			{
				approvalId: "ap-u1",
				toolCallId: "tc-u1",
				toolName: "workspace_manage_member",
				tier: 3,
				payload: {
					tier: 3,
					code: "hitl_remove_member_impact",
					params: { activeTaskCount: 0, overdueP0Count: 0, mode: "archive_only" },
					preview: null,
				},
				rawInput: { action: "remove", userId: "u-1", mode: "archive_only" },
			},
			{
				approvalId: "ap-u2",
				toolCallId: "tc-u2",
				toolName: "workspace_manage_member",
				tier: 3,
				payload: {
					tier: 3,
					code: "hitl_remove_member_impact",
					params: { activeTaskCount: 0, overdueP0Count: 0, mode: "archive_only" },
					preview: { activeTaskCount: 0, totalEstimatedHours: 0, overdueP0Tasks: [] },
				},
				rawInput: { action: "remove", userId: "u-2", mode: "archive_only" },
			},
		];
		expect(aggregateTier3Impact(unknownPreview)).toEqual({
			count: 2,
			totalActiveTasks: 0,
			totalEstimatedHours: 0,
			totalOverdueP0: 0,
			totalDocChunks: 0,
			hasIrreversible: false,
			hasUnknownImpact: true,
			requiresExplicitCheck: true,
		});
	});

	it("renders BulkApprovalBar only when >= 2 pending approvals exist in the same tier group", () => {
		const singleTier2 = {
			id: "m-single-t2",
			role: "assistant",
			parts: [
				{
					type: "tool-workspace_bulk_update_tasks",
					toolCallId: "c1",
					state: "approval-requested",
					input: { taskIds: ["t-eng-42"], status: "todo" },
					approval: {
						id: "ap-1",
						reason: JSON.stringify({
							tier: 2,
							code: "hitl_bulk_update_plan",
							params: { count: 1 },
						}),
					},
				},
			],
		} as unknown as UIMessage;
		expect(renderMessages([singleTier2])).not.toContain("Approve all");

		const twoTier2 = {
			id: "m-two-t2",
			role: "assistant",
			parts: [
				{
					type: "tool-workspace_bulk_update_tasks",
					toolCallId: "c1",
					state: "approval-requested",
					input: { taskIds: ["t-eng-42"], status: "todo" },
					approval: {
						id: "ap-1",
						reason: JSON.stringify({
							tier: 2,
							code: "hitl_bulk_update_plan",
							params: { count: 1 },
						}),
					},
				},
				{
					type: "tool-workspace_bulk_update_tasks",
					toolCallId: "c2",
					state: "approval-requested",
					input: { taskIds: ["t-eng-47"], status: "done" },
					approval: {
						id: "ap-2",
						reason: JSON.stringify({
							tier: 2,
							code: "hitl_bulk_update_plan",
							params: { count: 1 },
						}),
					},
				},
			],
		} as unknown as UIMessage;
		const twoTier2Html = renderMessages([twoTier2]);
		expect(twoTier2Html).toContain("sticky bottom-2");
		expect(twoTier2Html).toContain("2 pending plan approvals");
		expect(twoTier2Html).toContain("Approve all (2)");
		expect(twoTier2Html).toContain("Decline all");
		expect(twoTier2Html).not.toContain("high-impact approvals pending");

		const highImpactTier3 = {
			id: "m-two-t3-high",
			role: "assistant",
			parts: [
				{
					type: "tool-workspace_manage_member",
					toolCallId: "r1",
					state: "approval-requested",
					input: { action: "remove", userId: "u-deniz", mode: "hard_delete" },
					approval: {
						id: "ap-r1",
						reason: JSON.stringify({
							tier: 3,
							code: "hitl_remove_member_impact",
							params: { activeTaskCount: 2, overdueP0Count: 1, mode: "hard_delete" },
							preview: {
								activeTaskCount: 2,
								totalEstimatedHours: 16,
								overdueP0Tasks: [{ id: "t1" }],
							},
						}),
					},
				},
				{
					type: "tool-kb_delete_item",
					toolCallId: "d1",
					state: "approval-requested",
					input: { itemType: "document", id: "doc-1" },
					approval: {
						id: "ap-d1",
						reason: JSON.stringify({
							tier: 3,
							code: "hitl_delete_doc_impact",
							params: { documentId: "doc-1", title: "SLA", chunkCount: 8 },
						}),
					},
				},
			],
		} as unknown as UIMessage;
		const t3HighHtml = renderMessages([highImpactTier3]);
		expect(t3HighHtml).toContain("sticky bottom-2");
		expect(t3HighHtml).toContain("2 high-impact approvals pending");
		expect(t3HighHtml).not.toContain('type="checkbox"');
		expect(t3HighHtml).toContain(
			"High-impact batch — applies to all 2 items immediately and may not be reversible.",
		);
		expect(t3HighHtml).toContain("Includes irreversible action");
		expect(t3HighHtml).toContain("Confirm all (2)");
		expect(t3HighHtml).not.toMatch(/disabled=""[^>]*>Confirm all \(2\)</);

		const unknownPreviewTier3 = {
			id: "m-two-t3-unknown",
			role: "assistant",
			parts: [
				{
					type: "tool-workspace_manage_member",
					toolCallId: "ru1",
					state: "approval-requested",
					input: { action: "remove", userId: "u-1", mode: "archive_only" },
					approval: {
						id: "ap-ru1",
						reason: JSON.stringify({
							tier: 3,
							code: "hitl_remove_member_impact",
							params: { activeTaskCount: 0, overdueP0Count: 0, mode: "archive_only" },
							preview: null,
						}),
					},
				},
				{
					type: "tool-workspace_manage_member",
					toolCallId: "ru2",
					state: "approval-requested",
					input: { action: "remove", userId: "u-2", mode: "archive_only" },
					approval: {
						id: "ap-ru2",
						reason: JSON.stringify({
							tier: 3,
							code: "hitl_remove_member_impact",
							params: { activeTaskCount: 0, overdueP0Count: 0, mode: "archive_only" },
							preview: { activeTaskCount: 0, totalEstimatedHours: 0, overdueP0Tasks: [] },
						}),
					},
				},
			],
		} as unknown as UIMessage;
		const t3UnknownHtml = renderMessages([unknownPreviewTier3]);
		expect(t3UnknownHtml).toContain("Impact preview unavailable");
		expect(t3UnknownHtml).not.toContain("No active tasks or overdue P0s affected.");
		expect(t3UnknownHtml).not.toContain('type="checkbox"');
		expect(t3UnknownHtml).toContain("Confirm all (2)");
		expect(t3UnknownHtml).not.toMatch(/disabled=""[^>]*>Confirm all \(2\)</);

		const zeroImpactTier3 = {
			id: "m-two-t3-zero",
			role: "assistant",
			parts: [
				{
					type: "tool-workspace_manage_member",
					toolCallId: "rz1",
					state: "approval-requested",
					input: { action: "remove", userId: "u-1", mode: "archive_only" },
					approval: {
						id: "ap-rz1",
						reason: JSON.stringify({
							tier: 3,
							code: "hitl_remove_member_impact",
							params: { activeTaskCount: 0, overdueP0Count: 0, mode: "archive_only" },
							preview: { activeTaskCount: 0, totalEstimatedHours: 0, overdueP0Tasks: [] },
						}),
					},
				},
				{
					type: "tool-workspace_manage_member",
					toolCallId: "rz2",
					state: "approval-requested",
					input: { action: "remove", userId: "u-2", mode: "archive_only" },
					approval: {
						id: "ap-rz2",
						reason: JSON.stringify({
							tier: 3,
							code: "hitl_remove_member_impact",
							params: { activeTaskCount: 0, overdueP0Count: 0, mode: "archive_only" },
							preview: { activeTaskCount: 0, totalEstimatedHours: 0, overdueP0Tasks: [] },
						}),
					},
				},
			],
		} as unknown as UIMessage;
		const t3ZeroHtml = renderMessages([zeroImpactTier3]);
		expect(t3ZeroHtml).toContain("No active tasks or overdue P0s affected.");
		expect(t3ZeroHtml).not.toContain('type="checkbox"');
		expect(t3ZeroHtml).toContain("Confirm all (2)");
		expect(t3ZeroHtml).not.toMatch(/disabled=""[^>]*>Confirm all \(2\)</);
	});

	it("renders PlanPreviewCard for workspace_bulk_create_members and heterogeneous workspace_bulk_update_tasks", () => {
		const memberApprovalMsg = {
			id: "m-bulk-members",
			role: "assistant",
			parts: [
				{
					type: "tool-workspace_bulk_create_members",
					toolCallId: "call-bm-1",
					state: "approval-requested",
					input: {
						members: [
							{
								name: "Claire Moreau",
								email: "claire@example.com",
								role: "Backend Engineer",
								department: "Engineering",
								weeklyCapacityHours: 40,
							},
						],
					},
					approval: {
						id: "ap-bm-1",
						reason: JSON.stringify({
							tier: 2,
							code: "hitl_bulk_create_members_plan",
							params: { count: 1 },
						}),
					},
				},
			],
		} as unknown as UIMessage;
		const memberHtml = renderMessages([memberApprovalMsg]);
		expect(memberHtml).toContain("Review bulk member creation");
		expect(memberHtml).toContain("Claire Moreau");
		expect(memberHtml).toContain("claire@example.com");

		const hetUpdateMsg = {
			id: "m-het-update",
			role: "assistant",
			parts: [
				{
					type: "tool-workspace_bulk_update_tasks",
					toolCallId: "call-hu-1",
					state: "approval-requested",
					input: {
						updates: [
							{ taskId: "t-eng-42", status: "in_review" },
							{ taskId: "t-eng-47", status: "done", priority: "p1" },
						],
					},
					approval: {
						id: "ap-hu-1",
						reason: JSON.stringify({
							tier: 2,
							code: "hitl_bulk_update_plan",
							params: { count: 2, heterogeneous: true },
						}),
					},
				},
			],
		} as unknown as UIMessage;
		const hetHtml = renderToStaticMarkup(
			createElement(
				LocaleProvider,
				null,
				createElement(MessageList, {
					messages: [hetUpdateMsg],
					isStreaming: false,
					liveStatus: null,
					tasks: sampleTasks,
					users: [],
					memories: [],
					documents: [],
					onApproveTool: noop,
					onUndoAudit: noopAsync,
					onResolveConflict: noopAsync,
					onInspectTask: noop,
					onInspectMember: noop,
					onOpenKnowledge: noop,
					onIngestComplete: noop,
				}),
			),
		);
		expect(hetHtml).toContain("Apply tailored updates to 2 task(s).");
		expect(hetHtml).toContain("ENG-42");
		expect(hetHtml).toContain("ENG-47");
		expect(hetHtml).toContain("In review");
		expect(hetHtml).toContain("Done");
	});

	it("renders DestructiveImpactCard for workspace_bulk_remove_members and UndoReceiptBar on completion", () => {
		const approvalMsg = {
			id: "m-bulk-remove-wait",
			role: "assistant",
			parts: [
				{
					type: "tool-workspace_bulk_remove_members",
					toolCallId: "call-brm-1",
					state: "approval-requested",
					input: { userIds: ["u-1", "u-2", "u-3"], mode: "archive_only" },
					approval: {
						id: "ap-brm-1",
						reason: JSON.stringify({
							tier: 3,
							code: "hitl_bulk_remove_members_impact",
							params: { count: 3, mode: "archive_only", activeTaskCount: 2, overdueP0Count: 1 },
							preview: {
								members: [
									{
										id: "u-1",
										name: "Berkay Demir",
										activeTaskCount: 0,
										totalEstimatedHours: 0,
										overdueP0Count: 0,
									},
									{
										id: "u-2",
										name: "Cem Yıldız",
										activeTaskCount: 2,
										totalEstimatedHours: 14,
										overdueP0Count: 1,
									},
									{
										id: "u-3",
										name: "Defne Kaya",
										activeTaskCount: 0,
										totalEstimatedHours: 0,
										overdueP0Count: 0,
									},
								],
								activeTaskCount: 2,
								totalEstimatedHours: 14,
								overdueP0Tasks: [sampleTasks[0]],
								missingPreviewCount: 0,
							},
						}),
					},
				},
			],
		} as unknown as UIMessage;

		const waitHtml = renderMessages([approvalMsg]);
		expect(waitHtml).toContain("Confirm bulk member removal");
		expect(waitHtml).toContain("Berkay Demir");
		expect(waitHtml).toContain("Cem Yıldız");
		expect(waitHtml).toContain("Defne Kaya");
		expect(waitHtml).toContain("Confirm removal (3)");
		expect(waitHtml).toContain("ENG-42");

		const partialPreviewMsg = {
			id: "m-bulk-remove-partial",
			role: "assistant",
			parts: [
				{
					type: "tool-workspace_bulk_remove_members",
					toolCallId: "call-brm-partial",
					state: "approval-requested",
					input: { userIds: ["u-1", "u-missing"], mode: "archive_only" },
					approval: {
						id: "ap-brm-partial",
						reason: JSON.stringify({
							tier: 3,
							code: "hitl_bulk_remove_members_impact",
							params: { count: 2, mode: "archive_only", activeTaskCount: 0, overdueP0Count: 0 },
							preview: {
								members: [
									{
										id: "u-1",
										name: "Berkay Demir",
										activeTaskCount: 0,
										totalEstimatedHours: 0,
										overdueP0Count: 0,
									},
									{
										id: "u-missing",
										name: "u-missing",
										activeTaskCount: 0,
										totalEstimatedHours: 0,
										overdueP0Count: 0,
									},
								],
								activeTaskCount: 0,
								totalEstimatedHours: 0,
								overdueP0Tasks: [],
								missingPreviewCount: 1,
							},
						}),
					},
				},
			],
		} as unknown as UIMessage;
		expect(renderMessages([partialPreviewMsg])).toContain("Impact preview unavailable");

		const nullPreviewMsg = {
			id: "m-bulk-remove-null",
			role: "assistant",
			parts: [
				{
					type: "tool-workspace_bulk_remove_members",
					toolCallId: "call-brm-null",
					state: "approval-requested",
					input: { userIds: ["u-1", "u-2"], mode: "archive_only" },
					approval: {
						id: "ap-brm-null",
						reason: JSON.stringify({
							tier: 3,
							code: "hitl_bulk_remove_members_impact",
							params: { count: 2, mode: "archive_only", activeTaskCount: 0, overdueP0Count: 0 },
							preview: null,
						}),
					},
				},
			],
		} as unknown as UIMessage;
		const nullPreviewHtml = renderMessages([nullPreviewMsg]);
		expect(nullPreviewHtml).toContain("Impact preview unavailable");
		expect(nullPreviewHtml).not.toContain("0 active tasks");

		const doneMsg = {
			id: "m-bulk-remove-done",
			role: "assistant",
			parts: [
				{
					type: "tool-workspace_bulk_remove_members",
					toolCallId: "call-brm-2",
					state: "output-available",
					input: { userIds: ["u-1", "u-2", "u-3"], mode: "archive_only" },
					output: { removedCount: 3, users: [], auditIds: ["a1", "a2", "a3"] },
				},
			],
		} as unknown as UIMessage;
		expect(renderMessages([doneMsg])).toContain("Removed 3 team member(s)");
	});

	it("extracts AI SDK v7 approval.requestReason (with legacy reason fallback) for SchedulePreviewCard", () => {
		expect(
			extractApprovalReason({ id: "a1", requestReason: '{"tier":2}', reason: '{"tier":3}' }),
		).toBe('{"tier":2}');
		expect(extractApprovalReason({ id: "a2", requestReason: "   ", reason: '{"tier":3}' })).toBe(
			'{"tier":3}',
		);
		expect(extractApprovalReason({ id: "a3", reason: '{"tier":2}' })).toBe('{"tier":2}');
		expect(extractApprovalReason(null)).toBeUndefined();

		const pendingScheduleMsg = {
			id: "m-sched-v7",
			role: "assistant",
			parts: [
				{
					type: "tool-schedule_create",
					toolCallId: "call-sched-v7",
					state: "approval-requested",
					input: {
						title: "Backlog tasks",
						prompt: "Add 2 backlog tasks.",
						accessMode: "read_write",
						schedule: { kind: "once", delayMinutes: 20 },
						timezone: "Europe/Istanbul",
					},
					approval: {
						id: "apr-sched-v7",
						requestReason: JSON.stringify({
							tier: 2,
							code: "hitl_schedule_create",
							params: {
								title: "Backlog tasks",
								accessMode: "read_write",
								timezone: "Europe/Istanbul",
							},
							preview: {
								title: "Backlog tasks",
								prompt: "Add 2 backlog tasks.",
								accessMode: "read_write",
								schedule: { kind: "once", runAtIso: "2026-12-29T12:50:25.283Z" },
								timezone: "Europe/Istanbul",
								humanSchedule: "Tek sefer: 29 Ara 2026 15:50 (Europe/Istanbul)",
								upcomingRuns: ["2026-12-29T12:50:25.283Z"],
							},
						}),
					},
				},
			],
		} as unknown as UIMessage;

		const html = renderMessages([pendingScheduleMsg]);
		expect(html).toContain("Tek sefer: 29 Ara 2026 15:50 (Europe/Istanbul)");
		expect(html).not.toContain("No upcoming runs scheduled.");
	});
});
