import { DEFAULT_WORKSPACE_ID, type Locale } from "../../shared/constants";
import {
	computeUpcomingRuns,
	describeScheduleHuman,
	isValidIanaTimeZone,
	resolveToolScheduleSpec,
} from "../../shared/scheduling";
import { ToolScheduleSpecSchema } from "../../shared/schemas";
import type {
	BulkRemoveUsersPreview,
	HitlApprovalPayload,
	HitlDecision,
	HitlTier,
	ScheduledJob,
} from "../../shared/types";
import { getScheduledJobById } from "../scheduling/service";
import { getBulkUsersDeletePreview, getUserDeletePreview } from "../workspace/service";

export interface HitlEvaluation {
	tier: HitlTier;
	decision: HitlDecision;
	reason?: HitlApprovalPayload;
}

export interface HitlDeps {
	db: D1Database;
	workspaceId?: string;
	defaultTimeZone?: string;
	locale?: Locale;
}

function asRecord(input: unknown): Record<string, unknown> {
	return input && typeof input === "object" ? (input as Record<string, unknown>) : {};
}

/**
 * Deterministic server-side 4-tier HITL policy (Invariant #7).
 * Never relies on prompt wording alone.
 * - Tier 0 (Read/Search): not-applicable
 * - Tier 1 (Single reversible write): not-applicable (executes cleanly and returns [Undo] receipt without synthetic approval pairs)
 * - Tier 2 (Batch / ambiguous / conflict): user-approval with plan preview
 * - Tier 3 (Irreversible / cascading blast radius): user-approval with server dry-run preview
 */
export async function evaluateToolHitlPolicy(
	toolName: string,
	rawInput: unknown,
	deps?: HitlDeps,
): Promise<HitlEvaluation> {
	const input = asRecord(rawInput);

	switch (toolName) {
		case "workspace_search":
		case "workspace_get_member_workload":
		case "workspace_delete_preview":
		case "kb_search":
		case "web_search":
		case "render_ui":
		case "schedule_list":
			return { tier: 0, decision: "not-applicable" };

		case "workspace_upsert_task":
		case "kb_save_memory":
		case "kb_ingest_attachment":
			return { tier: 1, decision: "not-applicable" };

		case "workspace_bulk_reassign": {
			const taskIds = Array.isArray(input.taskIds)
				? input.taskIds.filter((x): x is string => typeof x === "string")
				: [];
			return {
				tier: 2,
				decision: "user-approval",
				reason: {
					tier: 2,
					code: "hitl_bulk_reassign_plan",
					params: {
						count: taskIds.length,
						toAssigneeId: typeof input.toAssigneeId === "string" ? input.toAssigneeId : "none",
					},
					preview: {
						taskIds,
						toAssigneeId: typeof input.toAssigneeId === "string" ? input.toAssigneeId : null,
					},
				},
			};
		}

		case "workspace_bulk_update_tasks": {
			if (Array.isArray(input.updates) && input.updates.length > 0) {
				const updates = input.updates
					.filter(
						(item): item is Record<string, unknown> =>
							Boolean(item) && typeof item === "object" && typeof item.taskId === "string",
					)
					.map((item) => ({
						taskId: item.taskId as string,
						...(typeof item.status === "string" ? { status: item.status } : {}),
						...(typeof item.priority === "string" ? { priority: item.priority } : {}),
						...("assigneeId" in item && item.assigneeId !== undefined
							? { assigneeId: typeof item.assigneeId === "string" ? item.assigneeId : null }
							: {}),
					}));
				return {
					tier: 2,
					decision: "user-approval",
					reason: {
						tier: 2,
						code: "hitl_bulk_update_plan",
						params: {
							count: updates.length,
							heterogeneous: true,
						},
						preview: {
							updates,
						},
					},
				};
			}

			const taskIds = Array.isArray(input.taskIds)
				? input.taskIds.filter((x): x is string => typeof x === "string")
				: [];
			const status = typeof input.status === "string" ? input.status : undefined;
			const priority = typeof input.priority === "string" ? input.priority : undefined;
			const hasAssignee = "assigneeId" in input && input.assigneeId !== undefined;
			const assigneeId =
				typeof input.assigneeId === "string"
					? input.assigneeId
					: input.assigneeId === null
						? null
						: undefined;
			return {
				tier: 2,
				decision: "user-approval",
				reason: {
					tier: 2,
					code: "hitl_bulk_update_plan",
					params: {
						count: taskIds.length,
						...(status ? { status } : {}),
						...(priority ? { priority } : {}),
						...(hasAssignee ? { assigneeId: assigneeId ?? "none" } : {}),
					},
					preview: {
						taskIds,
						status: status ?? null,
						priority: priority ?? null,
						assigneeId: hasAssignee ? (assigneeId ?? null) : undefined,
					},
				},
			};
		}

		case "workspace_bulk_create_tasks": {
			const rawTasks = Array.isArray(input.tasks) ? input.tasks : [];
			const tasks = rawTasks
				.filter(
					(item): item is Record<string, unknown> => Boolean(item) && typeof item === "object",
				)
				.map((item) => ({
					title: typeof item.title === "string" ? item.title : "",
					status: typeof item.status === "string" ? item.status : undefined,
					priority: typeof item.priority === "string" ? item.priority : undefined,
					assigneeId:
						typeof item.assigneeId === "string"
							? item.assigneeId
							: item.assigneeId === null
								? null
								: undefined,
					estimatedHours: typeof item.estimatedHours === "number" ? item.estimatedHours : undefined,
					dueDate:
						typeof item.dueDate === "string"
							? item.dueDate
							: item.dueDate === null
								? null
								: undefined,
				}));
			return {
				tier: 2,
				decision: "user-approval",
				reason: {
					tier: 2,
					code: "hitl_bulk_create_plan",
					params: { count: tasks.length },
					preview: { tasks },
				},
			};
		}

		case "workspace_bulk_create_members": {
			const rawMembers = Array.isArray(input.members) ? input.members : [];
			const members = rawMembers
				.filter(
					(item): item is Record<string, unknown> => Boolean(item) && typeof item === "object",
				)
				.map((item) => ({
					name: typeof item.name === "string" ? item.name : "",
					email: typeof item.email === "string" ? item.email : "",
					role: typeof item.role === "string" ? item.role : "",
					department: typeof item.department === "string" ? item.department : "",
					weeklyCapacityHours:
						typeof item.weeklyCapacityHours === "number" ? item.weeklyCapacityHours : undefined,
				}));
			return {
				tier: 2,
				decision: "user-approval",
				reason: {
					tier: 2,
					code: "hitl_bulk_create_members_plan",
					params: { count: members.length },
					preview: { members },
				},
			};
		}

		case "workspace_bulk_remove_members": {
			const rawIds = Array.isArray(input.userIds)
				? input.userIds
						.filter((x): x is string => typeof x === "string")
						.map((x) => x.trim())
						.filter(Boolean)
				: [];
			const uniqueIds = [...new Set(rawIds)];
			const mode = typeof input.mode === "string" ? input.mode : "archive_only";
			let preview: BulkRemoveUsersPreview = {
				members: uniqueIds.map((id) => ({
					id,
					name: id,
					activeTaskCount: 0,
					totalEstimatedHours: 0,
					overdueP0Count: 0,
				})),
				activeTaskCount: 0,
				totalEstimatedHours: 0,
				overdueP0Tasks: [],
				missingPreviewCount: uniqueIds.length,
			};

			if (deps && uniqueIds.length > 0) {
				try {
					const workspaceId = deps.workspaceId ?? DEFAULT_WORKSPACE_ID;
					preview = await getBulkUsersDeletePreview(deps.db, uniqueIds, new Date(), workspaceId);
				} catch {
					// keep fail-closed missingPreviewCount placeholder
				}
			}

			return {
				tier: 3,
				decision: "user-approval",
				reason: {
					tier: 3,
					code: "hitl_bulk_remove_members_impact",
					params: {
						count: uniqueIds.length,
						mode,
						activeTaskCount: preview.activeTaskCount,
						overdueP0Count: preview.overdueP0Tasks.length,
					},
					preview,
				},
			};
		}

		case "workspace_manage_member": {
			if (input.action !== "remove") {
				return { tier: 1, decision: "not-applicable" };
			}
			const userId = typeof input.userId === "string" ? input.userId : "";
			let preview: unknown = null;
			let activeTaskCount = 0;
			let overdueP0Count = 0;
			if (deps && userId) {
				try {
					const workspaceId = deps.workspaceId ?? DEFAULT_WORKSPACE_ID;
					const data = await getUserDeletePreview(deps.db, userId, new Date(), workspaceId);
					preview = data;
					activeTaskCount = data.activeTaskCount;
					overdueP0Count = data.overdueP0Tasks.length;
				} catch {
					preview = null;
				}
			}
			return {
				tier: 3,
				decision: "user-approval",
				reason: {
					tier: 3,
					code: "hitl_remove_member_impact",
					params: {
						userId,
						mode: typeof input.mode === "string" ? input.mode : "archive_only",
						activeTaskCount,
						overdueP0Count,
					},
					preview,
				},
			};
		}

		case "kb_delete_item": {
			if (input.itemType === "memory") {
				return { tier: 1, decision: "not-applicable" };
			}
			if (input.itemType !== "document") {
				return {
					tier: 2,
					decision: "user-approval",
					reason: {
						tier: 2,
						code: "hitl_unknown_tool",
						params: { toolName },
					},
				};
			}
			const docId = typeof input.id === "string" ? input.id : "";
			let title = docId;
			let chunkCount = 0;
			if (deps && docId) {
				try {
					const workspaceId = deps.workspaceId ?? DEFAULT_WORKSPACE_ID;
					const row = await deps.db
						.prepare(
							"SELECT title, chunk_count FROM kb_documents WHERE id = ? AND workspace_id = ?",
						)
						.bind(docId, workspaceId)
						.first<{ title: string; chunk_count: number }>();
					if (row) {
						title = row.title;
						chunkCount = row.chunk_count;
					}
				} catch {
					// keep fallback title & 0 chunkCount on transient D1 lookup error
				}
			}
			return {
				tier: 3,
				decision: "user-approval",
				reason: {
					tier: 3,
					code: "hitl_delete_doc_impact",
					params: { documentId: docId, title, chunkCount },
					preview: { documentId: docId, title, chunkCount },
				},
			};
		}

		case "schedule_create": {
			const title = typeof input.title === "string" ? input.title : "";
			const prompt = typeof input.prompt === "string" ? input.prompt : "";
			const accessMode =
				input.accessMode === "read_write" || input.accessMode === "read_only"
					? input.accessMode
					: "read_only";
			const rawTz = typeof input.timezone === "string" ? input.timezone.trim() : "";
			const hasExplicitInvalidTz = rawTz.length > 0 && !isValidIanaTimeZone(rawTz);
			const defaultTz =
				deps?.defaultTimeZone && isValidIanaTimeZone(deps.defaultTimeZone)
					? deps.defaultTimeZone
					: "UTC";
			const timezone = rawTz ? (hasExplicitInvalidTz ? "UTC" : rawTz) : defaultTz;
			const locale: Locale =
				input.locale === "tr" || input.locale === "en" ? input.locale : (deps?.locale ?? "en");
			const now = new Date();
			const parsedSpec = ToolScheduleSpecSchema.safeParse(input.schedule);
			const resolvedSpec =
				parsedSpec.success && !hasExplicitInvalidTz
					? resolveToolScheduleSpec(parsedSpec.data, timezone, now)
					: null;
			const humanSchedule =
				resolvedSpec !== null ? describeScheduleHuman(resolvedSpec, timezone, locale) : "";
			const upcomingRuns =
				resolvedSpec !== null ? computeUpcomingRuns(resolvedSpec, timezone, now, 3, 0) : [];

			return {
				tier: 2,
				decision: "user-approval",
				reason: {
					tier: 2,
					code: "hitl_schedule_create",
					params: { title, accessMode, timezone },
					preview: {
						title,
						prompt,
						accessMode,
						schedule: resolvedSpec ?? (parsedSpec.success ? parsedSpec.data : input.schedule),
						timezone,
						humanSchedule,
						upcomingRuns,
					},
				},
			};
		}

		case "schedule_manage": {
			const action = typeof input.action === "string" ? input.action : "";
			if (action === "dry_run") {
				return { tier: 0, decision: "not-applicable" };
			}
			if (action === "pause" || action === "resume" || action === "run_now") {
				return { tier: 1, decision: "not-applicable" };
			}
			if (action !== "update" && action !== "delete") {
				return {
					tier: 2,
					decision: "user-approval",
					reason: {
						tier: 2,
						code: "hitl_unknown_tool",
						params: { toolName },
					},
				};
			}

			const jobId = typeof input.jobId === "string" ? input.jobId : "";
			let currentJob: ScheduledJob | null = null;
			if (deps && jobId) {
				try {
					const workspaceId = deps.workspaceId ?? DEFAULT_WORKSPACE_ID;
					currentJob = await getScheduledJobById(deps.db, workspaceId, jobId);
				} catch {
					currentJob = null;
				}
			}

			const patch = asRecord(input.patch);
			const rawPatchTz = typeof patch.timezone === "string" ? patch.timezone.trim() : "";
			const hasExplicitInvalidPatchTz =
				action === "update" && rawPatchTz.length > 0 && !isValidIanaTimeZone(rawPatchTz);
			const effectiveTz =
				rawPatchTz && isValidIanaTimeZone(rawPatchTz)
					? rawPatchTz
					: currentJob && isValidIanaTimeZone(currentJob.timezone)
						? currentJob.timezone
						: "UTC";
			const effectiveLocale: Locale =
				patch.locale === "tr" || patch.locale === "en"
					? patch.locale
					: (currentJob?.locale ?? deps?.locale ?? "en");

			let humanSchedule = currentJob?.humanSchedule ?? "";
			let upcomingRuns = currentJob?.upcomingRuns ?? [];
			let resolvedUpdateSchedule: ReturnType<typeof resolveToolScheduleSpec> = null;
			if (action === "update") {
				const candidateSpec = patch.schedule !== undefined ? patch.schedule : currentJob?.schedule;
				const parsedSpec = ToolScheduleSpecSchema.safeParse(candidateSpec);
				const now = new Date();
				if (hasExplicitInvalidPatchTz) {
					humanSchedule = "";
					upcomingRuns = [];
				} else if (parsedSpec.success) {
					resolvedUpdateSchedule = resolveToolScheduleSpec(parsedSpec.data, effectiveTz, now);
					if (resolvedUpdateSchedule !== null) {
						humanSchedule = describeScheduleHuman(
							resolvedUpdateSchedule,
							effectiveTz,
							effectiveLocale,
						);
						upcomingRuns =
							patch.status === "paused"
								? []
								: computeUpcomingRuns(
										resolvedUpdateSchedule,
										effectiveTz,
										now,
										3,
										resolvedUpdateSchedule.kind === "once" ? 0 : (currentJob?.runCount ?? 0),
									);
					} else {
						humanSchedule = "";
						upcomingRuns = [];
					}
				} else if (patch.schedule !== undefined) {
					humanSchedule = "";
					upcomingRuns = [];
				}
				if (patch.status === "paused") {
					upcomingRuns = [];
				}
			}

			const normalizedPreviewPatch =
				action === "update"
					? resolvedUpdateSchedule !== null && patch.schedule !== undefined
						? { ...patch, schedule: resolvedUpdateSchedule }
						: patch
					: undefined;

			const title =
				action === "update" && typeof patch.title === "string"
					? patch.title
					: (currentJob?.title ?? jobId);
			const accessMode =
				action === "update" &&
				(patch.accessMode === "read_write" || patch.accessMode === "read_only")
					? patch.accessMode
					: (currentJob?.accessMode ?? "read_only");

			return {
				tier: 2,
				decision: "user-approval",
				reason: {
					tier: 2,
					code: action === "update" ? "hitl_schedule_update" : "hitl_schedule_delete",
					params: {
						jobId,
						action,
						...(currentJob ? { title: currentJob.title } : {}),
					},
					preview: {
						jobId,
						action,
						title,
						accessMode,
						timezone: effectiveTz,
						humanSchedule,
						upcomingRuns,
						...(currentJob
							? {
									currentTitle: currentJob.title,
									currentAccessMode: currentJob.accessMode,
									currentTimezone: currentJob.timezone,
									currentSchedule: currentJob.schedule,
									currentHumanSchedule: currentJob.humanSchedule,
									currentStatus: currentJob.status,
								}
							: {}),
						...(action === "update" && resolvedUpdateSchedule !== null
							? { schedule: resolvedUpdateSchedule }
							: {}),
						...(action === "update" ? { patch: normalizedPreviewPatch } : {}),
					},
				},
			};
		}

		default:
			// Unknown tools fail closed to user approval
			return {
				tier: 2,
				decision: "user-approval",
				reason: {
					tier: 2,
					code: "hitl_unknown_tool",
					params: { toolName },
				},
			};
	}
}
