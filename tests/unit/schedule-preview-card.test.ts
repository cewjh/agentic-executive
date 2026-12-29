import type { UIMessage } from "ai";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { traceLabelForTool } from "../../src/client/features/chat/ActivityTracePill";
import { SchedulePreviewCard } from "../../src/client/features/chat/cards/SchedulePreviewCard";
import { MessageList } from "../../src/client/features/chat/MessageList";
import { LocaleProvider } from "../../src/client/providers/LocaleProvider";
import type { HitlApprovalPayload } from "../../src/shared/types";

const noop = () => {};
const noopAsync = async () => true;

function renderWithLocale(node: React.ReactElement): string {
	return renderToStaticMarkup(createElement(LocaleProvider, null, node));
}

function renderMessages(messages: UIMessage[]): string {
	return renderWithLocale(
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
			onOpenAutomations: noop,
			onIngestComplete: noop,
		}),
	);
}

describe("SchedulePreviewCard & MessageList scheduling integration", () => {
	it("renders hitl_schedule_create approval preview with access mode, schedule, timezone, 3 formatted runs, and prompt", () => {
		const runs = [
			"2026-12-30T06:00:00.000Z",
			"2026-12-31T06:00:00.000Z",
			"2027-01-01T06:00:00.000Z",
		];
		const payload: HitlApprovalPayload = {
			tier: 2,
			code: "hitl_schedule_create",
			params: {
				title: "Weekday morning briefing",
				accessMode: "read_only",
				timezone: "Europe/Istanbul",
			},
			preview: {
				title: "Weekday morning briefing",
				prompt: "Summarize overdue P0 tasks and overloaded members every morning.",
				accessMode: "read_only",
				timezone: "Europe/Istanbul",
				humanSchedule: "Every day at 09:00",
				upcomingRuns: runs,
			},
		};

		const html = renderWithLocale(
			createElement(SchedulePreviewCard, {
				mode: "pending",
				toolName: "schedule_create",
				payload,
				rawInput: {
					title: "Weekday morning briefing",
					prompt: "Summarize overdue P0 tasks and overloaded members every morning.",
					accessMode: "read_only",
				},
				approvalState: "waiting",
				onRespond: noop,
			}),
		);

		expect(html).toContain("Review new automation");
		expect(html).toContain("Weekday morning briefing");
		expect(html).toContain("Read-only");
		expect(html).toContain("Every day at 09:00");
		expect(html).toContain("Europe/Istanbul");
		expect(html).toContain("Summarize overdue P0 tasks and overloaded members every morning.");
		expect(html).toContain("tabular-nums");
		// Exactly 3 list items rendered for the 3 upcoming timestamps
		const listItemMatches = html.match(/<li[^>]*>/g) ?? [];
		expect(listItemMatches).toHaveLength(3);
		// Warn rail (not danger rail)
		expect(html).toContain("var(--hitl-tier2-rail)");
		expect(html).toContain("Approve");
		expect(html).toContain("Decline");
	});

	it("handles hitl_schedule_update with empty upcomingRuns (paused or invalid timezone) without crashing", () => {
		const payload: HitlApprovalPayload = {
			tier: 2,
			code: "hitl_schedule_update",
			params: {
				jobId: "job-42",
				action: "update",
				title: "Weekly SLA digest",
			},
			preview: {
				jobId: "job-42",
				action: "update",
				title: "Weekly SLA digest",
				accessMode: "read_write",
				timezone: "Not/A_Zone",
				humanSchedule: "Mondays at 10:00",
				upcomingRuns: [],
				patch: {
					status: "paused",
					prompt: "Updated weekly SLA check prompt.",
				},
			},
		};

		const html = renderWithLocale(
			createElement(SchedulePreviewCard, {
				mode: "pending",
				toolName: "schedule_manage",
				payload,
				rawInput: { action: "update", jobId: "job-42", patch: { status: "paused" } },
				approvalState: "waiting",
				onRespond: noop,
			}),
		);

		expect(html).toContain("Review automation update");
		expect(html).toContain("Weekly SLA digest");
		expect(html).toContain("Read &amp; write");
		expect(html).toContain("UTC");
		expect(html).toContain("This update pauses the automation.");
		expect(html).toContain("No upcoming runs scheduled.");
		expect(html).toContain("Updated weekly SLA check prompt.");
	});

	it("renders hitl_schedule_delete approval preview with danger rail and target job info", () => {
		const payload: HitlApprovalPayload = {
			tier: 2,
			code: "hitl_schedule_delete",
			params: {
				jobId: "job-del-9",
				action: "delete",
				title: "Old Friday sync",
			},
			preview: {
				jobId: "job-del-9",
				action: "delete",
				title: "Old Friday sync",
				accessMode: "read_only",
				timezone: "UTC",
				humanSchedule: "Fridays at 17:00",
				upcomingRuns: [],
			},
		};

		const html = renderWithLocale(
			createElement(SchedulePreviewCard, {
				mode: "pending",
				toolName: "schedule_manage",
				payload,
				rawInput: { action: "delete", jobId: "job-del-9" },
				approvalState: "waiting",
				onRespond: noop,
			}),
		);

		expect(html).toContain("Confirm automation deletion");
		expect(html).toContain("Old Friday sync");
		expect(html).toContain("Automation ID: job-del-9");
		expect(html).toContain("var(--hitl-tier3-rail)");
		expect(html).toContain("Deletes this automation and its run history permanently.");
		expect(html).toContain("Delete automation");
		expect(html).not.toContain("autofocus");
	});

	it("renders settled receipt with Open in Automations button in MessageList for schedule_create and output-denied", () => {
		const createdMsg = {
			id: "m-sched-done",
			role: "assistant",
			parts: [
				{
					type: "tool-schedule_create",
					toolCallId: "tc-sc-1",
					state: "output-available",
					input: { title: "Morning brief", accessMode: "read_only" },
					output: {
						ok: true,
						job: {
							id: "job-1",
							title: "Morning brief",
							accessMode: "read_only",
							timezone: "UTC",
							humanSchedule: "Every day at 09:00",
							upcomingRuns: ["2026-12-30T09:00:00.000Z"],
						},
					},
					approval: {
						id: "ap-sc-1",
						approved: true,
						reason: JSON.stringify({
							tier: 2,
							code: "hitl_schedule_create",
							params: { title: "Morning brief" },
						}),
					},
				},
			],
		} as unknown as UIMessage;

		const createdHtml = renderMessages([createdMsg]);
		expect(createdHtml).toContain("Created automation: Morning brief");
		expect(createdHtml).toContain("Open in Automations");
		// Must not render duplicate PlanPreviewCard receipt
		expect(createdHtml).not.toContain("Approved and executed");

		const deniedMsg = {
			id: "m-sched-denied",
			role: "assistant",
			parts: [
				{
					type: "tool-schedule_manage",
					toolCallId: "tc-sm-1",
					state: "output-denied",
					input: { action: "delete", jobId: "job-1" },
					approval: {
						id: "ap-sm-1",
						approved: false,
						reason: JSON.stringify({
							tier: 2,
							code: "hitl_schedule_delete",
							params: { jobId: "job-1", action: "delete", title: "Morning brief" },
						}),
					},
				},
			],
		} as unknown as UIMessage;

		const deniedHtml = renderMessages([deniedMsg]);
		expect(deniedHtml).toContain("Automation change declined — no changes made");
		expect(deniedHtml).toContain("Open in Automations");
	});

	it("renders settled dry_run summaryMarkdown and skipped skipReason inside Test preview card", () => {
		const dryRunMsg = {
			id: "m-sched-dry-run",
			role: "assistant",
			parts: [
				{
					type: "tool-schedule_manage",
					toolCallId: "tc-sm-dry-1",
					state: "output-available",
					input: { action: "dry_run", jobId: "job-1" },
					output: {
						ok: true,
						action: "dry_run",
						result: {
							status: "completed",
							triggerType: "dry_run",
							summaryMarkdown: "2 overdue P0 tasks need reassignment before Friday.",
							actions: [],
							skipped: false,
						},
					},
				},
			],
		} as unknown as UIMessage;

		const dryRunHtml = renderMessages([dryRunMsg]);
		expect(dryRunHtml).toContain("Test");
		expect(dryRunHtml).toContain("2 overdue P0 tasks need reassignment before Friday.");
		expect(dryRunHtml).toContain("Open in Automations");

		const skippedDryRunMsg = {
			id: "m-sched-dry-skip",
			role: "assistant",
			parts: [
				{
					type: "tool-schedule_manage",
					toolCallId: "tc-sm-dry-2",
					state: "output-available",
					input: { action: "dry_run", jobId: "job-1" },
					output: {
						ok: true,
						action: "dry_run",
						result: {
							status: "skipped",
							triggerType: "dry_run",
							summaryMarkdown: "",
							actions: [],
							skipped: true,
							skipReason: "No overdue P0 tasks matched your condition.",
						},
					},
				},
			],
		} as unknown as UIMessage;

		const skippedHtml = renderMessages([skippedDryRunMsg]);
		expect(skippedHtml).toContain("Test");
		expect(skippedHtml).toContain("No overdue P0 tasks matched your condition.");
	});

	it("renders trace labels for schedule_list, schedule_create, and schedule_manage", () => {
		expect(traceLabelForTool("schedule_list")).toBe("Checking automations…");
		expect(traceLabelForTool("schedule_create")).toBe("Preparing automation…");
		expect(traceLabelForTool("schedule_manage")).toBe("Updating automation…");
	});
});
