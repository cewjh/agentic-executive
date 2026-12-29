import { Agent } from "agents";
import {
	type Locale,
	SCHEDULE_IDLE_AUTO_PAUSE_HOURS,
	SCHEDULE_ONCE_MISFIRE_WINDOW_MS,
	WORKSPACE_TTL_HOURS,
} from "../../shared/constants";
import { computeNextRunAt, isValidIanaTimeZone } from "../../shared/scheduling";
import type { ScheduleSpec, WorkspaceHubState } from "../../shared/types";
import { getWorkspaceById } from "../db/queries";
import type { ScheduledJobWorkflowPayload } from "../env";
import { computeRunIdempotencyKey } from "../scheduling/runner";
import { countWorkspaceHubBadges, createInboxItem } from "../scheduling/service";

const MS_PER_HOUR = 3_600_000;
const EXPIRY_CHECK_THROTTLE_MS = 3_600_000;

interface DueScheduledJobRow {
	id: string;
	title: string;
	schedule_spec_json: string;
	timezone: string;
	locale: Locale;
	next_run_at: string;
	run_count: number;
}

function safeParseScheduleSpec(raw: string): ScheduleSpec | null {
	try {
		return JSON.parse(raw) as ScheduleSpec;
	} catch {
		return null;
	}
}

/**
 * Workspace-scoped Durable Object (keyed 1:1 by workspaceId, Plan 011 §5.6):
 * - Hibernatable WebSocket push of WorkspaceHubState badges/revision to connected clients.
 * - Exact-second one-shot alarm multiplexing computed from D1 MIN(next_run_at).
 *   Never passes cron strings to this.schedule() because agents@0.37.1 cron is UTC-only.
 * - 96h TTL self-destruct alarm (expireWorkspace).
 */
export class WorkspaceHubAgent extends Agent<Env, WorkspaceHubState> {
	private lastExpiryCheckMs = 0;

	override initialState: WorkspaceHubState = {
		unreadPassiveCount: 0,
		unreadAlertCount: 0,
		activeScheduleCount: 0,
		revision: 0,
		lastEventAt: "",
	};

	private assertWorkspaceMatch(workspaceId: string): void {
		if (!workspaceId || workspaceId !== this.name) {
			throw new Error("forbidden_room");
		}
	}

	private async ensureExpiryAlarm(): Promise<void> {
		const nowMs = Date.now();
		if (nowMs - this.lastExpiryCheckMs < EXPIRY_CHECK_THROTTLE_MS) {
			return;
		}
		this.lastExpiryCheckMs = nowMs;

		const nowSec = Math.floor(nowMs / 1000);
		const ttlSec = WORKSPACE_TTL_HOURS * 3600;
		const halfTtlSec = Math.floor(ttlSec / 2);

		const existing = (await this.listSchedules({ type: "delayed" })).filter(
			(s) => s.callback === "expireWorkspace",
		);
		const validSchedule = existing.find(
			(s) => s.type === "delayed" && s.time - nowSec >= halfTtlSec,
		);
		if (validSchedule) {
			return;
		}

		for (const sched of existing) {
			await this.cancelSchedule(sched.id);
		}
		await this.schedule(ttlSec, "expireWorkspace", {});
	}

	override onConnect(): void {
		const workspaceId = this.name;
		void this.syncWorkspace(workspaceId).catch(() => {});
		void this.ensureExpiryAlarm().catch(() => {});
	}

	async syncWorkspace(workspaceId: string): Promise<WorkspaceHubState> {
		this.assertWorkspaceMatch(workspaceId);
		const counts = await countWorkspaceHubBadges(this.env.DB, workspaceId);
		const nextState: WorkspaceHubState = {
			unreadPassiveCount: counts.unreadPassiveCount,
			unreadAlertCount: counts.unreadAlertCount,
			activeScheduleCount: counts.activeScheduleCount,
			revision: (this.state?.revision ?? 0) + 1,
			lastEventAt: new Date().toISOString(),
		};
		this.setState(nextState);
		await this.rearmNextAlarm(workspaceId);
		return nextState;
	}

	async rearmNextAlarm(workspaceId: string): Promise<void> {
		this.assertWorkspaceMatch(workspaceId);

		const row = await this.env.DB.prepare(
			`SELECT MIN(next_run_at) AS next_run_at
			 FROM scheduled_jobs
			 WHERE workspace_id = ? AND status = 'active' AND next_run_at IS NOT NULL`,
		)
			.bind(workspaceId)
			.first<{ next_run_at: string | null }>();

		const existing = (await this.listSchedules()).filter((s) => s.callback === "triggerDueJobs");
		for (const sched of existing) {
			await this.cancelSchedule(sched.id);
		}

		if (row?.next_run_at) {
			const targetMs = Date.parse(row.next_run_at);
			if (!Number.isNaN(targetMs)) {
				const fireAt = new Date(Math.max(Date.now() + 1000, targetMs));
				await this.schedule(fireAt, "triggerDueJobs", { workspaceId }, { idempotent: true });
			}
		}
	}

	async triggerDueJobs(payload: { workspaceId: string }): Promise<void> {
		const workspaceId = payload?.workspaceId;
		this.assertWorkspaceMatch(workspaceId);

		const now = new Date();
		const nowMs = now.getTime();
		const nowIso = now.toISOString();

		const ws = await getWorkspaceById(this.env.DB, workspaceId);
		if (!ws || Date.parse(ws.expiresAt) <= nowMs) {
			await this.destroy();
			return;
		}

		const idleCutoffMs = nowMs - SCHEDULE_IDLE_AUTO_PAUSE_HOURS * MS_PER_HOUR;
		const isWorkspaceIdle = Date.parse(ws.lastActiveAt) < idleCutoffMs;

		const dueRes = await this.env.DB.prepare(
			`SELECT id, title, schedule_spec_json, timezone, locale, next_run_at, run_count
			 FROM scheduled_jobs
			 WHERE workspace_id = ? AND status = 'active' AND next_run_at IS NOT NULL AND next_run_at <= ?
			 ORDER BY next_run_at ASC
			 LIMIT 20`,
		)
			.bind(workspaceId, nowIso)
			.all<DueScheduledJobRow>();

		for (const row of dueRes.results) {
			const spec = safeParseScheduleSpec(row.schedule_spec_json);
			const scheduledForIso = row.next_run_at;
			const safeTz = isValidIanaTimeZone(row.timezone) ? row.timezone : "UTC";

			if (!spec) {
				await this.env.DB.prepare(
					`UPDATE scheduled_jobs
					 SET status = 'auto_paused', next_run_at = NULL, last_error_code = 'INVALID_SCHEDULE_SPEC', updated_at = ?
					 WHERE workspace_id = ? AND id = ? AND status = 'active'`,
				)
					.bind(nowIso, workspaceId, row.id)
					.run();
				continue;
			}

			// Protect Free Tier quota: auto-pause recurring automations on idle demo workspaces.
			if (isWorkspaceIdle && spec.kind !== "once") {
				await this.env.DB.prepare(
					`UPDATE scheduled_jobs
					 SET status = 'auto_paused', next_run_at = NULL, last_error_code = 'IDLE_AUTO_PAUSED', updated_at = ?
					 WHERE workspace_id = ? AND id = ? AND status = 'active'`,
				)
					.bind(nowIso, workspaceId, row.id)
					.run();
				continue;
			}

			// One-shot misfire policy: emit missed-run alert instead of executing stale jobs (> 60m late).
			if (
				spec.kind === "once" &&
				nowMs - Date.parse(scheduledForIso) > SCHEDULE_ONCE_MISFIRE_WINDOW_MS
			) {
				const markRes = await this.env.DB.prepare(
					`UPDATE scheduled_jobs
					 SET status = 'completed', next_run_at = NULL, updated_at = ?
					 WHERE workspace_id = ? AND id = ? AND status = 'active' AND next_run_at = ?`,
				)
					.bind(nowIso, workspaceId, row.id, scheduledForIso)
					.run();
				if ((markRes.meta?.changes ?? 0) > 0) {
					const title =
						row.locale === "tr" ? `Kaçırılan çalıştırma: ${row.title}` : `Missed run: ${row.title}`;
					const body =
						row.locale === "tr"
							? `Tek seferlik otomasyon planlanan zamandan (${scheduledForIso}) 60 dakikadan fazla geciktiği için atlandı ve tamamlandı olarak işaretlendi.`
							: `This one-time automation was more than 60 minutes past its scheduled time (${scheduledForIso}) and was skipped.`;
					await createInboxItem(this.env.DB, {
						workspaceId,
						jobId: row.id,
						runId: null,
						kind: "alert",
						severity: "warn",
						title,
						bodyMarkdown: body,
						metaCode: "inbox_alert_missed_once",
						metaParams: { scheduledForIso },
						now,
					});
				}
				continue;
			}

			// Recurring jobs coalesce to the single next future occurrence (never backfill).
			const nextRunAt =
				spec.kind === "once" ? null : computeNextRunAt(spec, safeTz, now, row.run_count + 1);
			const nextStatus = nextRunAt ? "active" : "completed";

			const advanceRes = await this.env.DB.prepare(
				`UPDATE scheduled_jobs
				 SET status = ?, next_run_at = ?, updated_at = ?
				 WHERE workspace_id = ? AND id = ? AND status = 'active' AND next_run_at = ?`,
			)
				.bind(nextStatus, nextRunAt, nowIso, workspaceId, row.id, scheduledForIso)
				.run();

			if ((advanceRes.meta?.changes ?? 0) === 0) {
				continue;
			}

			if (this.env.SCHEDULED_JOB_WORKFLOW) {
				const deterministicId = `sched-${await computeRunIdempotencyKey(
					workspaceId,
					row.id,
					scheduledForIso,
				)}`;
				const workflow = this.env
					.SCHEDULED_JOB_WORKFLOW as unknown as Workflow<ScheduledJobWorkflowPayload>;
				try {
					await workflow.create({
						id: deterministicId,
						params: {
							workspaceId,
							jobId: row.id,
							scheduledForIso,
						},
					});
				} catch (err) {
					console.warn("[workspace-hub] workflow create failed", deterministicId, err);
				}
			}
		}

		await this.syncWorkspace(workspaceId);
	}

	async expireWorkspace(): Promise<void> {
		await this.destroy();
	}
}
