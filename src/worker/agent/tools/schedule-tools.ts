import { type ToolSet, tool } from "ai";
import { z } from "zod";
import type { Locale } from "../../../shared/constants";
import { resolveToolScheduleSpec } from "../../../shared/scheduling";
import {
	LocaleSchema,
	ScheduleAccessModeSchema,
	ToolScheduleSpecSchema,
	UpdateScheduleInputSchema,
} from "../../../shared/schemas";
import type { ReplyLanguageMode } from "../../../shared/types";
import type { AppEnv } from "../../env";
import { executeScheduledJob } from "../../scheduling/runner";
import {
	createScheduledJob,
	deleteScheduledJob,
	getScheduledJobById,
	listJobRuns,
	listScheduledJobs,
	notifyWorkspaceHub,
	ScheduleValidationError,
	updateScheduledJob,
} from "../../scheduling/service";
import { buildPostRagLanguageAnchor } from "../prompts";

export interface ScheduleToolsOptions {
	workspaceId: string;
	locale: Locale;
	defaultTimeZone: string;
	replyLanguageMode?: ReplyLanguageMode;
}

const SchedulePatchToolSchema = z.object({
	title: z.string().trim().min(1).max(120).optional(),
	prompt: z.string().trim().min(1).max(4000).optional(),
	accessMode: ScheduleAccessModeSchema.optional(),
	schedule: ToolScheduleSpecSchema.optional(),
	timezone: z.string().trim().min(1).max(64).optional(),
	locale: LocaleSchema.optional(),
	status: z.enum(["active", "paused"]).optional(),
});

/**
 * 3 consolidated scheduling tools (Plan 011 §5.9) keeping active chat tools <= 19
 * and key order strictly deterministic per session for prefix-cache stability.
 */
export function createScheduleTools(env: AppEnv, opts: ScheduleToolsOptions): ToolSet {
	const replyLanguageMode = opts.replyLanguageMode ?? "auto";
	const anchor = () => buildPostRagLanguageAnchor(opts.locale, replyLanguageMode);

	return {
		schedule_list: tool({
			description:
				"List all scheduled automations in the current workspace, or inspect a single automation by jobId with optional recent run history.",
			inputSchema: z.object({
				jobId: z.string().min(1).optional(),
				includeHistory: z.boolean().optional(),
			}),
			execute: async ({ jobId, includeHistory }) => {
				if (jobId) {
					const job = await getScheduledJobById(env.DB, opts.workspaceId, jobId);
					if (!job) {
						return {
							ok: false,
							found: false,
							error: "not_found",
							jobId,
							languageAnchor: anchor(),
						};
					}
					const runs = includeHistory
						? await listJobRuns(env.DB, opts.workspaceId, jobId, 10)
						: undefined;
					return {
						ok: true,
						found: true,
						job,
						...(runs !== undefined ? { runs } : {}),
						languageAnchor: anchor(),
					};
				}
				const jobs = await listScheduledJobs(env.DB, opts.workspaceId);
				return {
					ok: true,
					jobs,
					count: jobs.length,
					languageAnchor: anchor(),
				};
			},
		}),

		schedule_create: tool({
			description:
				"Create a new scheduled automation with schedule.kind in 'once' | 'interval' | 'daily' | 'weekly' | 'monthly' | 'cron'. For 'once', prefer delayMinutes (relative requests like 'in 20 minutes') or localDateTime (absolute local YYYY-MM-DDTHH:mm with NO offset/Z). Default accessMode to 'read_only' for briefings/summaries/monitoring/alerts; use 'read_write' only when creating or modifying records. Keep titles aligned with the actual interval (min 15 min) and report the exact returned humanSchedule after approval. Requires user approval via UI preview card.",
			inputSchema: z.object({
				title: z.string().trim().min(1).max(120),
				prompt: z.string().trim().min(1).max(4000),
				accessMode: ScheduleAccessModeSchema,
				schedule: ToolScheduleSpecSchema,
				timezone: z.string().trim().min(1).max(64).optional(),
				locale: LocaleSchema.optional(),
			}),
			execute: async ({ title, prompt, accessMode, schedule, timezone, locale }) => {
				try {
					const effectiveTz = timezone || opts.defaultTimeZone;
					const canonicalSchedule = resolveToolScheduleSpec(schedule, effectiveTz, new Date());
					if (!canonicalSchedule) {
						return {
							ok: false,
							error: "INVALID_SCHEDULE",
							message:
								"Invalid schedule specification or calendar date for the selected time zone.",
							languageAnchor: anchor(),
						};
					}
					const job = await createScheduledJob(env.DB, opts.workspaceId, {
						title,
						prompt,
						accessMode,
						schedule: canonicalSchedule,
						timezone: effectiveTz,
						locale: locale ?? opts.locale,
					});
					await notifyWorkspaceHub(env, opts.workspaceId);
					return {
						ok: true,
						job,
						upcomingRuns: job.upcomingRuns,
						humanSchedule: job.humanSchedule,
						languageAnchor: anchor(),
					};
				} catch (err) {
					if (err instanceof ScheduleValidationError) {
						return {
							ok: false,
							error: err.code,
							message: err.message,
							languageAnchor: anchor(),
						};
					}
					throw err;
				}
			},
		}),

		schedule_manage: tool({
			description:
				"Manage an existing scheduled automation: dry_run (preview, read-only), pause, resume, run_now, update (requires user approval), or delete (requires user approval).",
			inputSchema: z.object({
				action: z.enum(["update", "pause", "resume", "delete", "run_now", "dry_run"]),
				jobId: z.string().min(1),
				patch: SchedulePatchToolSchema.optional(),
			}),
			execute: async ({ action, jobId, patch }) => {
				try {
					switch (action) {
						case "pause": {
							const job = await updateScheduledJob(env.DB, opts.workspaceId, jobId, {
								status: "paused",
							});
							if (!job) {
								return { ok: false, error: "not_found", jobId, languageAnchor: anchor() };
							}
							await notifyWorkspaceHub(env, opts.workspaceId);
							return { ok: true, action, job, languageAnchor: anchor() };
						}
						case "resume": {
							const job = await updateScheduledJob(env.DB, opts.workspaceId, jobId, {
								status: "active",
							});
							if (!job) {
								return { ok: false, error: "not_found", jobId, languageAnchor: anchor() };
							}
							await notifyWorkspaceHub(env, opts.workspaceId);
							return { ok: true, action, job, languageAnchor: anchor() };
						}
						case "update": {
							let normalizedPatch: Record<string, unknown> = patch ? { ...patch } : {};
							if (patch?.schedule !== undefined) {
								let effectiveTz = patch.timezone;
								if (!effectiveTz) {
									const existing = await getScheduledJobById(env.DB, opts.workspaceId, jobId);
									if (!existing) {
										return { ok: false, error: "not_found", jobId, languageAnchor: anchor() };
									}
									effectiveTz = existing.timezone;
								}
								const canonicalSchedule = resolveToolScheduleSpec(
									patch.schedule,
									effectiveTz,
									new Date(),
								);
								if (!canonicalSchedule) {
									return {
										ok: false,
										error: "INVALID_SCHEDULE",
										message:
											"Invalid schedule specification or calendar date for the selected time zone.",
										languageAnchor: anchor(),
									};
								}
								normalizedPatch = { ...normalizedPatch, schedule: canonicalSchedule };
							}
							const parsedPatch = UpdateScheduleInputSchema.safeParse(normalizedPatch);
							if (!parsedPatch.success) {
								return {
									ok: false,
									error: "invalid_patch",
									message: "Provide at least one valid field in patch to update.",
									languageAnchor: anchor(),
								};
							}
							const job = await updateScheduledJob(
								env.DB,
								opts.workspaceId,
								jobId,
								parsedPatch.data,
							);
							if (!job) {
								return { ok: false, error: "not_found", jobId, languageAnchor: anchor() };
							}
							await notifyWorkspaceHub(env, opts.workspaceId);
							return {
								ok: true,
								action,
								job,
								upcomingRuns: job.upcomingRuns,
								humanSchedule: job.humanSchedule,
								languageAnchor: anchor(),
							};
						}
						case "delete": {
							const deleted = await deleteScheduledJob(env.DB, opts.workspaceId, jobId);
							if (!deleted) {
								return { ok: false, error: "not_found", jobId, languageAnchor: anchor() };
							}
							await notifyWorkspaceHub(env, opts.workspaceId);
							return { ok: true, action, deleted: true, jobId, languageAnchor: anchor() };
						}
						case "run_now": {
							const result = await executeScheduledJob(env, {
								workspaceId: opts.workspaceId,
								jobId,
								triggerType: "manual",
							});
							if (result.status === "missing") {
								return { ok: false, error: "not_found", jobId, languageAnchor: anchor() };
							}
							await notifyWorkspaceHub(env, opts.workspaceId);
							return { ok: result.status !== "failed", action, result, languageAnchor: anchor() };
						}
						case "dry_run": {
							const result = await executeScheduledJob(env, {
								workspaceId: opts.workspaceId,
								jobId,
								triggerType: "dry_run",
							});
							if (result.status === "missing") {
								return { ok: false, error: "not_found", jobId, languageAnchor: anchor() };
							}
							return { ok: result.status !== "failed", action, result, languageAnchor: anchor() };
						}
					}
				} catch (err) {
					if (err instanceof ScheduleValidationError) {
						return {
							ok: false,
							error: err.code,
							message: err.message,
							languageAnchor: anchor(),
						};
					}
					throw err;
				}
			},
		}),
	};
}
