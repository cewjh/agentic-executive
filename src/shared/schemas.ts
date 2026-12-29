import { z } from "zod";
import {
	MAX_ATTACHMENTS_PER_TURN,
	MAX_WORKSPACE_THREADS,
	MIN_SCHEDULE_INTERVAL_MINUTES,
	PLUGIN_IDS,
	SUPPORTED_LOCALES,
} from "./constants";
import { isValidIanaTimeZone, parseCronExpression } from "./scheduling";

export const PluginIdSchema = z.enum(PLUGIN_IDS);
export const LocaleSchema = z.enum(SUPPORTED_LOCALES);

export const TaskStatusSchema = z.enum([
	"backlog",
	"todo",
	"in_progress",
	"in_review",
	"done",
	"cancelled",
]);
export const TaskPrioritySchema = z.enum(["p0", "p1", "p2", "p3"]);
export const UserStatusSchema = z.enum(["active", "archived", "deleted"]);
export const RecordStateSchema = z.enum(["active", "deleted"]);

export const KbDocumentStatusSchema = z.enum([
	"indexing",
	"active",
	"superseded",
	"deleted",
	"failed",
]);
export const KbMemoryKindSchema = z.enum(["fact", "preference", "rule", "episode"]);
export const KbMemoryStatusSchema = z.enum(["active", "pending_conflict", "superseded", "deleted"]);

export const HitlTierSchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
export const HitlDecisionSchema = z.enum(["not-applicable", "approved", "user-approval"]);

export const NeutralMessageSchema = z.object({
	code: z.string().min(1),
	params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
});

export const UserSchema = z.object({
	id: z.string().min(1),
	name: z.string().min(1),
	email: z.email(),
	role: z.string().min(1),
	department: z.string().min(1),
	weeklyCapacityHours: z.number().positive(),
	avatarInitials: z.string().min(1).max(3),
	status: UserStatusSchema,
	createdAt: z.string(),
	updatedAt: z.string(),
});

export const TaskSchema = z.object({
	id: z.string().min(1),
	key: z.string().min(1),
	title: z.string().min(1),
	description: z.string(),
	status: TaskStatusSchema,
	priority: TaskPrioritySchema,
	assigneeId: z.string().nullable(),
	estimatedHours: z.number().nonnegative(),
	dueDate: z
		.string()
		.regex(/^\d{4}-\d{2}-\d{2}$/)
		.nullable(),
	recordState: RecordStateSchema,
	createdAt: z.string(),
	updatedAt: z.string(),
});

export const PluginSchema = z.object({
	id: PluginIdSchema,
	enabled: z.boolean(),
	configJson: z.string(),
	updatedAt: z.string(),
});

export const KbDocumentSchema = z.object({
	id: z.string().min(1),
	docFamilyId: z.string().min(1),
	versionOrdinal: z.number().int().positive(),
	title: z.string().min(1),
	summary: z.string().nullable(),
	filename: z.string().min(1),
	mimeType: z.string().min(1),
	sizeBytes: z.number().int().nonnegative(),
	r2Key: z.string().min(1),
	contentHash: z.string().min(1),
	chunkCount: z.number().int().nonnegative(),
	workflowId: z.string().nullable(),
	status: KbDocumentStatusSchema,
	errorCode: z.string().nullable(),
	createdAt: z.string(),
	updatedAt: z.string(),
});

export const KbMemorySchema = z.object({
	id: z.string().min(1),
	kind: KbMemoryKindSchema,
	content: z.string().min(1),
	contentHash: z.string().min(1),
	source: z.string().min(1),
	supersedesId: z.string().nullable(),
	conflictWithId: z.string().nullable(),
	status: KbMemoryStatusSchema,
	expiresAt: z.string().nullable(),
	createdAt: z.string(),
	updatedAt: z.string(),
	lastUsedAt: z.string().nullable(),
});

export const KbUploadResponseSchema = z.object({
	document: KbDocumentSchema,
	workflowId: z.string(),
	duplicate: z.boolean().optional(),
});

export const KbIngestEventSchema = z.object({
	type: z.enum([
		"step_started",
		"step_completed",
		"step_errored",
		"workflow_completed",
		"workflow_errored",
		"workflow_terminated",
	]),
	step: z.enum(["extract", "chunk", "embed", "finalize"]).optional(),
	eventId: z.number().int().nonnegative(),
	errorCode: z.string().optional(),
});

export const KbSearchRequestSchema = z.object({
	query: z.string().min(1).max(2000),
	topKDocs: z.number().int().min(1).max(20).optional(),
	topKMemories: z.number().int().min(1).max(15).optional(),
});

export const KbSearchResultSchema = z.object({
	docs: z.array(
		z.object({
			chunkId: z.string(),
			documentId: z.string(),
			title: z.string(),
			heading: z.string().nullable(),
			content: z.string(),
			score: z.number(),
		}),
	),
	memories: z.array(
		z.object({
			id: z.string(),
			kind: KbMemoryKindSchema,
			content: z.string(),
			source: z.string(),
			score: z.number(),
		}),
	),
});

export const AuditActionSchema = z.object({
	id: z.string().min(1),
	entityType: z.string().min(1),
	entityId: z.string().min(1),
	action: z.string().min(1),
	previousStateJson: z.string().nullable(),
	newStateJson: z.string().nullable(),
	undoneAt: z.string().nullable(),
	summaryCode: z.string().min(1),
	summaryParamsJson: z.string(),
	createdAt: z.string(),
});

export const TogglePluginInputSchema = z.object({
	enabled: z.boolean(),
});

export const CreateUserInputSchema = z.object({
	name: z.string().trim().min(1).max(120),
	email: z.email(),
	role: z.string().trim().min(1).max(120),
	department: z.string().trim().min(1).max(120),
	weeklyCapacityHours: z.number().finite().positive().max(168).default(40),
});

export const UpdateUserInputSchema = z
	.object({
		name: z.string().trim().min(1).max(120).optional(),
		email: z.email().optional(),
		role: z.string().trim().min(1).max(120).optional(),
		department: z.string().trim().min(1).max(120).optional(),
		weeklyCapacityHours: z.number().finite().positive().max(168).optional(),
	})
	.refine((obj) => Object.keys(obj).length > 0, { message: "At least one field is required" });

export const RemoveUserInputSchema = z
	.object({
		mode: z.enum(["reassign_and_archive", "archive_only", "hard_delete"]),
		reassignToUserId: z.string().min(1).optional(),
	})
	.refine((data) => data.mode !== "reassign_and_archive" || Boolean(data.reassignToUserId), {
		message: "reassignToUserId is required when mode is reassign_and_archive",
	});

const DueDateInputSchema = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/)
	.nullable();

export const CreateTaskInputSchema = z.object({
	key: z.string().trim().min(1).max(24).optional(),
	title: z.string().trim().min(1).max(200),
	description: z.string().max(4000).default(""),
	status: TaskStatusSchema.default("todo"),
	priority: TaskPrioritySchema.default("p2"),
	assigneeId: z.string().min(1).nullable().default(null),
	estimatedHours: z.number().finite().nonnegative().max(1000).default(4),
	dueDate: DueDateInputSchema.default(null),
});

export const UpdateTaskInputSchema = z
	.object({
		title: z.string().trim().min(1).max(200).optional(),
		description: z.string().max(4000).optional(),
		status: TaskStatusSchema.optional(),
		priority: TaskPrioritySchema.optional(),
		assigneeId: z.string().min(1).nullable().optional(),
		estimatedHours: z.number().finite().nonnegative().max(1000).optional(),
		dueDate: DueDateInputSchema.optional(),
	})
	.refine((obj) => Object.keys(obj).length > 0, { message: "At least one field is required" });

export const CreateMemoryInputSchema = z.object({
	kind: KbMemoryKindSchema.default("fact"),
	content: z.string().trim().min(1).max(2000),
	source: z.string().trim().min(1).max(120).default("inspector"),
	expiresAt: z.string().nullable().optional(),
});

export const UpdateMemoryInputSchema = z
	.object({
		kind: KbMemoryKindSchema.optional(),
		content: z.string().trim().min(1).max(2000).optional(),
		expiresAt: z.string().nullable().optional(),
	})
	.refine((obj) => Object.keys(obj).length > 0, { message: "At least one field is required" });

export const ResolveConflictInputSchema = z.object({
	resolution: z.enum(["replace_old", "keep_both", "cancel"]),
});

export const ReplyLanguageModeSchema = z.enum(["auto", "always_tr", "always_en"]);
export const PrivacyModeSchema = z.enum(["standard", "zdr"]);

export const WorkspaceQuotaSchema = z.object({
	day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
	chatTurnsUsed: z.number().int().nonnegative(),
	chatTurnsLimit: z.number().int().positive(),
	kbUploadsUsed: z.number().int().nonnegative(),
	kbUploadsLimit: z.number().int().positive(),
	scheduledRunsUsed: z.number().int().nonnegative().optional(),
	scheduledRunsLimit: z.number().int().positive().optional(),
	resetAt: z.string(),
});

export const WorkspaceLimitsSchema = z.object({
	ttlHours: z.number().int().positive(),
	maxKbDocs: z.number().int().positive(),
	maxDocChunks: z.number().int().positive(),
	maxKbFileBytes: z.number().int().positive(),
	maxKbMemories: z.number().int().positive(),
	maxTasks: z.number().int().positive(),
	maxUsers: z.number().int().positive(),
	maxThreads: z.number().int().positive(),
	maxMessageChars: z.number().int().positive(),
	maxAttachmentsPerTurn: z.number().int().positive(),
	maxActiveSchedules: z.number().int().positive().optional(),
	maxTotalSchedules: z.number().int().positive().optional(),
	minScheduleIntervalMinutes: z.number().int().positive().optional(),
});

export const SessionInfoSchema = z.object({
	workspaceId: z.string().regex(/^ws[0-9a-f]{24}$/),
	createdAt: z.string(),
	expiresAt: z.string(),
	quota: WorkspaceQuotaSchema,
	limits: WorkspaceLimitsSchema,
	isNew: z.boolean().optional(),
});

export const ResetSessionInputSchema = z.object({
	threadIds: z
		.array(z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/))
		.max(MAX_WORKSPACE_THREADS)
		.optional(),
});

export const ChatBodyOptionsSchema = z.object({
	locale: LocaleSchema.optional(),
	replyLanguageMode: ReplyLanguageModeSchema.optional(),
	privacyMode: PrivacyModeSchema.optional(),
	timeZone: z.string().min(1).max(64).optional(),
	attachments: z
		.array(
			z.object({
				fileId: z.string().min(1),
				r2Key: z.string().min(1),
				filename: z.string().min(1),
				mimeType: z.string().min(1),
				sizeBytes: z.number().int().nonnegative(),
			}),
		)
		.max(MAX_ATTACHMENTS_PER_TURN)
		.optional(),
});

export const ScheduleAccessModeSchema = z
	.enum(["read_only", "read_write"])
	.describe(
		"Use 'read_only' for briefings, summaries, monitoring, or alerts; use 'read_write' ONLY when the automation must create or modify workspace tasks, members, or memories.",
	);
export const ScheduleStatusSchema = z.enum(["active", "paused", "completed", "auto_paused"]);
export const ScheduleTriggerTypeSchema = z.enum(["scheduled", "manual", "dry_run"]);
export const JobRunStatusSchema = z.enum(["running", "completed", "skipped", "failed"]);
export const InboxItemKindSchema = z.enum(["briefing", "action_receipt", "alert"]);
export const InboxItemSeveritySchema = z.enum(["info", "warn", "danger"]);
export const InboxItemStatusSchema = z.enum(["unread", "read", "archived"]);

export const LocalTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const LocalDateTimeSchema = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/);

const ScheduleBoundsShape = {
	endsAtIso: z.iso.datetime({ offset: true }).nullable().optional(),
	maxRuns: z.number().int().positive().max(10_000).nullable().optional(),
};

export const ScheduleSpecSchema = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("once"),
		runAtIso: z.iso.datetime({ offset: true }),
		...ScheduleBoundsShape,
	}),
	z.object({
		kind: z.literal("interval"),
		everyMinutes: z.number().int().min(MIN_SCHEDULE_INTERVAL_MINUTES).max(43_200),
		...ScheduleBoundsShape,
	}),
	z.object({
		kind: z.literal("daily"),
		localTime: LocalTimeSchema,
		...ScheduleBoundsShape,
	}),
	z.object({
		kind: z.literal("weekly"),
		daysOfWeek: z.array(z.number().int().min(1).max(7)).min(1).max(7),
		localTime: LocalTimeSchema,
		...ScheduleBoundsShape,
	}),
	z.object({
		kind: z.literal("monthly"),
		dayOfMonth: z.union([z.number().int().min(1).max(31), z.literal("last")]),
		localTime: LocalTimeSchema,
		...ScheduleBoundsShape,
	}),
	z.object({
		kind: z.literal("cron"),
		expression: z
			.string()
			.trim()
			.min(9)
			.max(100)
			.refine((expr) => parseCronExpression(expr) !== null, {
				message: "Invalid 5-field cron expression",
			}),
		...ScheduleBoundsShape,
	}),
]);

export const ToolScheduleSpecSchema = z.discriminatedUnion("kind", [
	z
		.object({
			kind: z.literal("once").describe("Single one-time run"),
			delayMinutes: z
				.number()
				.int()
				.min(1)
				.max(43_200)
				.optional()
				.describe(
					"Preferred for relative requests like 'in 20 minutes'. Server adds this to current time.",
				),
			localDateTime: LocalDateTimeSchema.optional().describe(
				"Preferred for absolute local dates/times like '2026-12-30T14:30' (NO offset, NO Z). Server converts using timezone.",
			),
			runAtIso: z.iso
				.datetime({ offset: true })
				.optional()
				.describe(
					"Fallback only: ISO-8601 datetime WITH the exact numeric offset from <turn_context> (e.g. +03:00). Never replace a local offset with Z.",
				),
			...ScheduleBoundsShape,
		})
		.refine(
			(v) =>
				v.delayMinutes !== undefined || v.localDateTime !== undefined || v.runAtIso !== undefined,
			{ message: "Provide delayMinutes, localDateTime, or runAtIso for kind 'once'" },
		),
	z.object({
		kind: z.literal("interval"),
		everyMinutes: z
			.number()
			.int()
			.min(MIN_SCHEDULE_INTERVAL_MINUTES)
			.max(43_200)
			.describe("Minimum 15 minutes; keep title consistent with the actual interval."),
		...ScheduleBoundsShape,
	}),
	z.object({
		kind: z.literal("daily"),
		localTime: LocalTimeSchema.describe("Local wall-clock time in HH:mm (24h)"),
		...ScheduleBoundsShape,
	}),
	z.object({
		kind: z.literal("weekly"),
		daysOfWeek: z
			.array(z.number().int().min(1).max(7))
			.min(1)
			.max(7)
			.describe("ISO weekday numbers: 1=Mon..7=Sun"),
		localTime: LocalTimeSchema.describe("Local wall-clock time in HH:mm (24h)"),
		...ScheduleBoundsShape,
	}),
	z.object({
		kind: z.literal("monthly"),
		dayOfMonth: z
			.union([z.number().int().min(1).max(31), z.literal("last")])
			.describe("Day 1..31 or 'last'"),
		localTime: LocalTimeSchema.describe("Local wall-clock time in HH:mm (24h)"),
		...ScheduleBoundsShape,
	}),
	z.object({
		kind: z.literal("cron"),
		expression: z
			.string()
			.trim()
			.min(9)
			.max(100)
			.refine((expr) => parseCronExpression(expr) !== null, {
				message: "Invalid 5-field cron expression",
			})
			.describe("Standard 5-field cron expression in the automation timezone"),
		...ScheduleBoundsShape,
	}),
]);

const IanaTimeZoneSchema = z
	.string()
	.trim()
	.min(1)
	.max(64)
	.refine((tz) => isValidIanaTimeZone(tz), {
		message: "Invalid IANA time zone",
	});

export const CreateScheduleInputSchema = z.object({
	title: z.string().trim().min(1).max(120),
	prompt: z.string().trim().min(1).max(4000),
	accessMode: ScheduleAccessModeSchema,
	schedule: ScheduleSpecSchema,
	timezone: IanaTimeZoneSchema.optional(),
	locale: LocaleSchema.optional(),
	startPaused: z.boolean().optional(),
});

export const UpdateScheduleInputSchema = z
	.object({
		title: z.string().trim().min(1).max(120).optional(),
		prompt: z.string().trim().min(1).max(4000).optional(),
		accessMode: ScheduleAccessModeSchema.optional(),
		schedule: ScheduleSpecSchema.optional(),
		timezone: IanaTimeZoneSchema.optional(),
		locale: LocaleSchema.optional(),
		status: z.enum(["active", "paused"]).optional(),
	})
	.refine((obj) => Object.keys(obj).length > 0, { message: "At least one field is required" });

export const UpdateInboxItemInputSchema = z.object({
	status: InboxItemStatusSchema,
});

export const RunScheduleInputSchema = z.object({
	dryRun: z.boolean().optional(),
});
