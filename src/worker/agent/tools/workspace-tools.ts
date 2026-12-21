import { type ToolSet, tool } from "ai";
import { z } from "zod";
import { DEFAULT_WORKSPACE_ID, type Locale } from "../../../shared/constants";
import { TaskPrioritySchema, TaskStatusSchema } from "../../../shared/schemas";
import type { ReplyLanguageMode } from "../../../shared/types";
import { computeTaskSummary } from "../../../shared/workload";
import {
	createTask,
	createTasksBulk,
	createUser,
	getUserDeletePreview,
	getWorkspaceWorkload,
	listTasks,
	listUsers,
	removeUser,
	updateTask,
	updateUser,
} from "../../workspace/service";
import { buildPostRagLanguageAnchor } from "../prompts";

export function createSerialQueue(): <T>(fn: () => Promise<T>) => Promise<T> {
	let tail: Promise<unknown> = Promise.resolve();
	return <T>(fn: () => Promise<T>): Promise<T> => {
		const next = tail.then(fn, fn);
		tail = next.then(
			() => undefined,
			() => undefined,
		);
		return next;
	};
}

export function createWorkspaceTools(
	db: D1Database,
	locale: Locale = "en",
	replyLanguageMode: ReplyLanguageMode = "auto",
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): ToolSet {
	const anchor = () => buildPostRagLanguageAnchor(locale, replyLanguageMode);
	const enqueueWrite = createSerialQueue();
	return {
		workspace_search: tool({
			description:
				"Search Workspace Hub tasks and active team members in one call. Returns human-readable task keys (e.g. ENG-42), overdue flags, active members, and deterministic summary counts (byStatus, byPriority, overdueCount, overdueP0Count, totalEstimatedHours) computed over all matching tasks.",
			inputSchema: z.object({
				q: z.string().max(200).optional(),
				status: TaskStatusSchema.optional(),
				priority: TaskPrioritySchema.optional(),
				assigneeId: z.string().optional(),
				overdueOnly: z.boolean().optional(),
			}),
			execute: async (input) => {
				const [tasks, users] = await Promise.all([
					listTasks(db, input, new Date(), workspaceId),
					listUsers(db, workspaceId),
				]);
				const summary = computeTaskSummary(tasks);
				return { tasks: tasks.slice(0, 25), users, summary, languageAnchor: anchor() };
			},
		}),

		workspace_get_member_workload: tool({
			description:
				"Compute deterministic live team workload percentages, active hours, overdue counts, and P0 overdue counts from D1. Never estimate percentages yourself.",
			inputSchema: z.object({
				userId: z.string().optional(),
			}),
			execute: async ({ userId }) => {
				const data = await getWorkspaceWorkload(db, new Date(), workspaceId);
				if (userId) {
					return {
						members: data.members.filter((m) => m.userId === userId),
						summary: data.summary,
						languageAnchor: anchor(),
					};
				}
				return { ...data, languageAnchor: anchor() };
			},
		}),

		workspace_upsert_task: tool({
			description:
				"Create a new task (omit taskId) or update an existing task (provide taskId). Single reversible write returning an auditId for 1-click Undo.",
			inputSchema: z.object({
				taskId: z.string().optional(),
				title: z.string().min(1).max(200).optional(),
				description: z.string().max(4000).optional(),
				status: TaskStatusSchema.optional(),
				priority: TaskPrioritySchema.optional(),
				assigneeId: z.string().nullable().optional(),
				estimatedHours: z.number().finite().nonnegative().max(1000).optional(),
				dueDate: z
					.string()
					.regex(/^\d{4}-\d{2}-\d{2}$/)
					.nullable()
					.optional(),
			}),
			execute: async (input) =>
				enqueueWrite(async () => {
					if (input.taskId) {
						const { taskId, ...patch } = input;
						const res = await updateTask(db, taskId, patch, new Date(), workspaceId);
						return { ...res, operation: "updated", undoScope: "workspace" as const };
					}
					if (!input.title) {
						throw new Error("title is required when creating a task");
					}
					const res = await createTask(
						db,
						{
							title: input.title,
							description: input.description ?? "",
							status: input.status ?? "todo",
							priority: input.priority ?? "p2",
							assigneeId: input.assigneeId ?? null,
							estimatedHours: input.estimatedHours ?? 4,
							dueDate: input.dueDate ?? null,
						},
						new Date(),
						workspaceId,
					);
					return { ...res, operation: "created", undoScope: "workspace" as const };
				}),
		}),

		workspace_manage_member: tool({
			description:
				"Create, update, or remove a Workspace Hub team member. Removal is Tier-3 gated with server-computed blast-radius preview.",
			inputSchema: z.object({
				action: z.enum(["create", "update", "remove"]),
				userId: z.string().optional(),
				name: z.string().min(1).max(120).optional(),
				email: z.email().optional(),
				role: z.string().min(1).max(120).optional(),
				department: z.string().min(1).max(120).optional(),
				weeklyCapacityHours: z.number().finite().positive().max(168).optional(),
				mode: z.enum(["reassign_and_archive", "archive_only", "hard_delete"]).optional(),
				reassignToUserId: z.string().optional(),
			}),
			execute: async (input) =>
				enqueueWrite(async () => {
					if (input.action === "create") {
						if (!input.name || !input.email || !input.role || !input.department) {
							throw new Error("name, email, role, and department are required to create a member");
						}
						const res = await createUser(
							db,
							{
								name: input.name,
								email: input.email,
								role: input.role,
								department: input.department,
								weeklyCapacityHours: input.weeklyCapacityHours ?? 40,
							},
							new Date(),
							workspaceId,
						);
						return { ...res, action: "create", undoScope: "workspace" as const };
					}
					if (!input.userId) {
						throw new Error("userId is required for update or remove");
					}
					if (input.action === "update") {
						const res = await updateUser(
							db,
							input.userId,
							{
								name: input.name,
								email: input.email,
								role: input.role,
								department: input.department,
								weeklyCapacityHours: input.weeklyCapacityHours,
							},
							new Date(),
							workspaceId,
						);
						return { ...res, action: "update", undoScope: "workspace" as const };
					}
					const res = await removeUser(
						db,
						input.userId,
						{
							mode: input.mode ?? "archive_only",
							reassignToUserId: input.reassignToUserId,
						},
						new Date(),
						workspaceId,
					);
					return { ...res, action: "remove", undoScope: "workspace" as const };
				}),
		}),

		workspace_bulk_reassign: tool({
			description:
				"Reassign multiple tasks to a target team member (or unassign with null). Requires Tier-2 user approval before running.",
			inputSchema: z.object({
				taskIds: z.array(z.string().min(1)).min(1).max(50),
				toAssigneeId: z.string().min(1).nullable(),
			}),
			execute: async ({ taskIds, toAssigneeId }) =>
				enqueueWrite(async () => {
					const moved = [];
					const auditIds: string[] = [];
					for (const taskId of taskIds) {
						const res = await updateTask(
							db,
							taskId,
							{ assigneeId: toAssigneeId },
							new Date(),
							workspaceId,
						);
						moved.push(res.task);
						auditIds.push(res.auditId);
					}
					return {
						movedCount: moved.length,
						tasks: moved,
						auditIds,
						undoScope: "workspace" as const,
					};
				}),
		}),

		workspace_bulk_update_tasks: tool({
			description:
				"Update status, priority, and/or assigneeId for multiple tasks in a single batch call. Requires Tier-2 user approval before running. Prefer this over calling workspace_upsert_task repeatedly for 2+ tasks.",
			inputSchema: z
				.object({
					taskIds: z.array(z.string().min(1)).min(1).max(50),
					status: TaskStatusSchema.optional(),
					priority: TaskPrioritySchema.optional(),
					assigneeId: z.string().min(1).nullable().optional(),
				})
				.refine(
					(v) => v.status !== undefined || v.priority !== undefined || v.assigneeId !== undefined,
					{
						message: "At least one field (status, priority, or assigneeId) is required",
					},
				),
			execute: async ({ taskIds, status, priority, assigneeId }) =>
				enqueueWrite(async () => {
					const patch: {
						status?: typeof status;
						priority?: typeof priority;
						assigneeId?: typeof assigneeId;
					} = {};
					if (status !== undefined) patch.status = status;
					if (priority !== undefined) patch.priority = priority;
					if (assigneeId !== undefined) patch.assigneeId = assigneeId;

					const updated = [];
					const auditIds: string[] = [];
					for (const taskId of taskIds) {
						const res = await updateTask(db, taskId, patch, new Date(), workspaceId);
						updated.push(res.task);
						auditIds.push(res.auditId);
					}
					return {
						updatedCount: updated.length,
						tasks: updated,
						auditIds,
						patch,
						undoScope: "workspace" as const,
						languageAnchor: anchor(),
					};
				}),
		}),

		workspace_bulk_create_tasks: tool({
			description:
				"Create multiple tasks in a single atomic batch call. Requires Tier-2 user approval before running. Prefer this over calling workspace_upsert_task repeatedly when creating 2 or more tasks.",
			inputSchema: z.object({
				tasks: z
					.array(
						z.object({
							title: z.string().min(1).max(200),
							description: z.string().max(4000).optional(),
							status: TaskStatusSchema.optional(),
							priority: TaskPrioritySchema.optional(),
							assigneeId: z.string().min(1).nullable().optional(),
							estimatedHours: z.number().finite().nonnegative().max(1000).optional(),
							dueDate: z
								.string()
								.regex(/^\d{4}-\d{2}-\d{2}$/)
								.nullable()
								.optional(),
						}),
					)
					.min(1)
					.max(25),
			}),
			execute: async ({ tasks }) =>
				enqueueWrite(async () => {
					const normalized = tasks.map((item) => ({
						title: item.title,
						description: item.description ?? "",
						status: item.status ?? "todo",
						priority: item.priority ?? "p2",
						assigneeId: item.assigneeId ?? null,
						estimatedHours: item.estimatedHours ?? 4,
						dueDate: item.dueDate ?? null,
					}));
					const res = await createTasksBulk(db, normalized, new Date(), workspaceId);
					return {
						...res,
						undoScope: "workspace" as const,
						languageAnchor: anchor(),
					};
				}),
		}),

		workspace_delete_preview: tool({
			description:
				"Dry-run blast-radius preview for removing a team member: active tasks, overdue P0s, total hours, and lowest-load reassignment candidates.",
			inputSchema: z.object({
				userId: z.string().min(1),
			}),
			execute: async ({ userId }) => {
				return getUserDeletePreview(db, userId, new Date(), workspaceId);
			},
		}),
	};
}
