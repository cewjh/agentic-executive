import { DEFAULT_WORKSPACE_ID } from "../../shared/constants";
import type {
	BulkRemoveMemberPreviewItem,
	BulkRemoveUsersPreview,
	HitlApprovalPayload,
	HitlDecision,
	HitlTier,
	TaskWithDerived,
} from "../../shared/types";
import { getUserDeletePreview } from "../workspace/service";

export interface HitlEvaluation {
	tier: HitlTier;
	decision: HitlDecision;
	reason?: HitlApprovalPayload;
}

export interface HitlDeps {
	db: D1Database;
	workspaceId?: string;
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
				? input.userIds.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
				: [];
			const uniqueIds = [...new Set(rawIds)];
			const mode = typeof input.mode === "string" ? input.mode : "archive_only";
			let activeTaskCount = 0;
			let totalEstimatedHours = 0;
			const overdueP0Tasks: TaskWithDerived[] = [];
			const members: BulkRemoveMemberPreviewItem[] = [];
			let missingPreviewCount = 0;

			if (deps && uniqueIds.length > 0) {
				const workspaceId = deps.workspaceId ?? DEFAULT_WORKSPACE_ID;
				const settled = await Promise.allSettled(
					uniqueIds.map((uid) => getUserDeletePreview(deps.db, uid, new Date(), workspaceId)),
				);
				for (let i = 0; i < settled.length; i += 1) {
					const item = settled[i];
					const uid = uniqueIds[i] ?? "";
					if (item?.status === "fulfilled") {
						const data = item.value;
						members.push({
							id: data.user.id,
							name: data.user.name,
							activeTaskCount: data.activeTaskCount,
							totalEstimatedHours: data.totalEstimatedHours,
							overdueP0Count: data.overdueP0Tasks.length,
						});
						activeTaskCount += data.activeTaskCount;
						totalEstimatedHours += data.totalEstimatedHours;
						overdueP0Tasks.push(...data.overdueP0Tasks);
					} else {
						missingPreviewCount += 1;
						members.push({
							id: uid,
							name: uid,
							activeTaskCount: 0,
							totalEstimatedHours: 0,
							overdueP0Count: 0,
						});
					}
				}
			} else {
				missingPreviewCount = uniqueIds.length;
			}

			const preview: BulkRemoveUsersPreview = {
				members,
				activeTaskCount,
				totalEstimatedHours: Math.round(totalEstimatedHours * 10) / 10,
				overdueP0Tasks,
				missingPreviewCount,
			};

			return {
				tier: 3,
				decision: "user-approval",
				reason: {
					tier: 3,
					code: "hitl_bulk_remove_members_impact",
					params: {
						count: uniqueIds.length,
						mode,
						activeTaskCount,
						overdueP0Count: overdueP0Tasks.length,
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
