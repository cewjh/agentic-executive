import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import type { AppEnv, ScheduledJobWorkflowPayload } from "../env";
import { executeScheduledJob } from "../scheduling/runner";
import { notifyWorkspaceHub } from "../scheduling/service";

export type { ScheduledJobWorkflowPayload };

/**
 * Durable ScheduledJobWorkflow (Plan 011 §5.7):
 * Executes strictly in 2 steps (`execute-scheduled-job`, `sync-workspace-hub`)
 * to preserve the Cloudflare Workers Free Tier 3,000 steps/day budget.
 */
export class ScheduledJobWorkflow extends WorkflowEntrypoint<AppEnv, ScheduledJobWorkflowPayload> {
	override async run(event: WorkflowEvent<ScheduledJobWorkflowPayload>, step: WorkflowStep) {
		const { workspaceId, jobId, scheduledForIso } = event.payload;

		const result = await step.do("execute-scheduled-job", async () => {
			return executeScheduledJob(this.env, {
				workspaceId,
				jobId,
				triggerType: "scheduled",
				scheduledForIso,
			});
		});

		await step.do("sync-workspace-hub", async () => {
			await notifyWorkspaceHub(this.env, workspaceId);
		});

		return result;
	}
}
