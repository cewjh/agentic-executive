import { type ToolSet, tool } from "ai";
import { z } from "zod";
import {
	DEFAULT_WORKSPACE_ID,
	type Locale,
	MAX_WORKSPACE_TASKS,
	MAX_WORKSPACE_USERS,
} from "../../../shared/constants";
import { TaskPrioritySchema, TaskStatusSchema } from "../../../shared/schemas";
import type { BulkTaskUpdateItem, ReplyLanguageMode } from "../../../shared/types";
import { computeTaskSummary } from "../../../shared/workload";
import {
	createTask,
	createTasksBulk,
	createUser,
	createUsersBulk,
	getMemberStatusSummary,
	getUserDeletePreview,
	getWorkspaceWorkload,
	listTasks,
	listUsers,
	removeUser,
	removeUsersBulk,
	updateTask,
	updateTasksBulk,
	updateUser,
} from "../../workspace/service";
import { buildPostRagLanguageAnchor } from "../prompts";

export const WorkspaceBulkCreateMembersInputSchema = z.object({
	members: z
		.array(
			z.object({
				name: z.string().min(1).max(120),
				email: z
					.email()
					.describe("ASCII-only email address without diacritics (e.g. gokhan.sari@example.com)"),
				role: z.string().min(1).max(120),
				department: z.string().min(1).max(120),
				weeklyCapacityHours: z.number().finite().positive().max(168).optional(),
			}),
		)
		.min(1)
		.max(MAX_WORKSPACE_USERS),
});

export const WorkspaceBulkRemoveMembersInputSchema = z
	.object({
		userIds: z.array(z.string().min(1)).min(1).max(MAX_WORKSPACE_USERS),
		mode: z.enum(["reassign_and_archive", "archive_only", "hard_delete"]).default("archive_only"),
		reassignToUserId: z.string().min(1).optional(),
	})
	.refine((data) => data.mode !== "reassign_and_archive" || Boolean(data.reassignToUserId), {
		message: "reassignToUserId is required when mode is reassign_and_archive",
	});

export const WorkspaceBulkUpdateTasksInputSchema = z
	.object({
		taskIds: z.array(z.string().min(1)).min(1).max(50).optional(),
		status: TaskStatusSchema.optional(),
		priority: TaskPrioritySchema.optional(),
		assigneeId: z.string().min(1).nullable().optional(),
		updates: z
			.array(
				z
					.object({
						taskId: z.string().min(1),
						status: TaskStatusSchema.optional(),
						priority: TaskPrioritySchema.optional(),
						assigneeId: z.string().min(1).nullable().optional(),
					})
					.refine(
						(u) => u.status !== undefined || u.priority !== undefined || u.assigneeId !== undefined,
						{
							message: "Each update item requires at least one of status, priority, or assigneeId",
						},
					),
			)
			.min(1)
			.max(50)
			.optional(),
	})
	.refine(
		(v) =>
			(v.updates !== undefined && v.updates.length > 0) ||
			(v.taskIds !== undefined &&
				v.taskIds.length > 0 &&
				(v.status !== undefined || v.priority !== undefined || v.assigneeId !== undefined)),
		{
			message:
				"Provide either updates[] or taskIds[] with at least one field (status, priority, or assigneeId)",
		},
	);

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
				"Search Workspace Hub tasks and active team members in one call. Returns human-readable task keys (e.g. ENG-42), overdue flags, active members, deterministic task summary counts (byStatus, byPriority, overdueCount, overdueP0Count, totalEstimatedHours), and memberSummary (totalUsers, activeUsers, archivedUsers, deletedUsers, maxActiveUsers, remainingUserCapacity).",
			inputSchema: z.object({
				q: z.string().max(200).optional(),
				status: TaskStatusSchema.optional(),
				priority: TaskPrioritySchema.optional(),
				assigneeId: z.string().optional(),
				overdueOnly: z.boolean().optional(),
			}),
			execute: async (input) => {
				const [tasks, users, memberSummary] = await Promise.all([
					listTasks(db, input, new Date(), workspaceId),
					listUsers(db, workspaceId),
					getMemberStatusSummary(db, workspaceId),
				]);
				const summary = computeTaskSummary(tasks);
				return {
					tasks: tasks.slice(0, 25),
					users,
					summary,
					memberSummary,
					languageAnchor: anchor(),
				};
			},
		}),

		workspace_get_member_workload: tool({
			description:
				"Compute deterministic live team workload percentages, active hours, overdue counts, and P0 overdue counts from D1. Omit userId to retrieve all active members in a single call. Never estimate percentages yourself.",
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
			description: `Create, update, or remove a single Workspace Hub team member (workspace cap: ${MAX_WORKSPACE_USERS} active members total). Prefer workspace_bulk_create_members when adding 2+ members and workspace_bulk_remove_members when removing 2+ members. Call directly — removal automatically opens a UI impact-confirmation card.`,
			inputSchema: z.object({
				action: z.enum(["create", "update", "remove"]),
				userId: z.string().optional(),
				name: z.string().min(1).max(120).optional(),
				email: z
					.email()
					.describe("ASCII-only email address without diacritics (e.g. gokhan.sari@example.com)")
					.optional(),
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

		workspace_bulk_create_members: tool({
			description: `Create multiple team members in a single atomic batch call (workspace cap: ${MAX_WORKSPACE_USERS} active members total). Call directly — the UI automatically presents a confirmation card before executing. Prefer this over calling workspace_manage_member repeatedly when adding 2 or more members.`,
			inputSchema: WorkspaceBulkCreateMembersInputSchema,
			execute: async ({ members }) =>
				enqueueWrite(async () => {
					const normalized = members.map((m) => ({
						name: m.name,
						email: m.email,
						role: m.role,
						department: m.department,
						weeklyCapacityHours: m.weeklyCapacityHours ?? 40,
					}));
					const res = await createUsersBulk(db, normalized, new Date(), workspaceId);
					return {
						...res,
						undoScope: "workspace" as const,
						languageAnchor: anchor(),
					};
				}),
		}),

		workspace_bulk_remove_members: tool({
			description: `Remove or archive multiple team members in a single atomic batch call (up to ${MAX_WORKSPACE_USERS} members). Call directly — the UI automatically presents a combined impact-confirmation card before executing. Always prefer this over calling workspace_manage_member repeatedly when removing 2 or more members.`,
			inputSchema: WorkspaceBulkRemoveMembersInputSchema,
			execute: async ({ userIds, mode, reassignToUserId }) =>
				enqueueWrite(async () => {
					const resolvedMode = mode ?? "archive_only";
					const res = await removeUsersBulk(
						db,
						userIds,
						{
							mode: resolvedMode,
							reassignToUserId,
						},
						new Date(),
						workspaceId,
					);
					return {
						...res,
						action: "remove",
						mode: resolvedMode,
						undoScope: "workspace" as const,
						languageAnchor: anchor(),
					};
				}),
		}),

		workspace_bulk_reassign: tool({
			description:
				"Reassign multiple tasks to a target team member (or unassign with null). Call directly — the UI automatically presents a confirmation card before executing.",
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
				"Update status, priority, and/or assigneeId for multiple tasks in a single batch call. Use taskIds[] + fields for a uniform change, or updates[] for per-task different changes (e.g. distributing tasks across different statuses) in one call. Call directly — the UI automatically presents a confirmation card before executing.",
			inputSchema: WorkspaceBulkUpdateTasksInputSchema,
			execute: async ({ taskIds, status, priority, assigneeId, updates }) =>
				enqueueWrite(async () => {
					const patch: {
						status?: typeof status;
						priority?: typeof priority;
						assigneeId?: typeof assigneeId;
					} = {};
					if (status !== undefined) patch.status = status;
					if (priority !== undefined) patch.priority = priority;
					if (assigneeId !== undefined) patch.assigneeId = assigneeId;

					const isHeterogeneous = Boolean(updates && updates.length > 0);
					const appliedUpdates: BulkTaskUpdateItem[] = isHeterogeneous
						? (updates ?? [])
						: (taskIds ?? []).map((taskId) => ({ taskId, ...patch }));

					const res = await updateTasksBulk(db, appliedUpdates, new Date(), workspaceId);
					return {
						updatedCount: res.updatedCount,
						tasks: res.tasks,
						auditIds: res.auditIds,
						patch: isHeterogeneous ? {} : patch,
						updates: appliedUpdates,
						undoScope: "workspace" as const,
						languageAnchor: anchor(),
					};
				}),
		}),

		workspace_bulk_create_tasks: tool({
			description: `Create multiple tasks in a single atomic batch call (workspace cap: ${MAX_WORKSPACE_TASKS} active tasks total). Call directly — the UI automatically presents a confirmation card before executing. Prefer this over calling workspace_upsert_task repeatedly when creating 2 or more tasks.`,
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
