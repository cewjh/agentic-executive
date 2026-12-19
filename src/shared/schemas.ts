import { z } from "zod";
import { PLUGIN_IDS, SUPPORTED_LOCALES } from "./constants";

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
	workflowId: z.string().min(1),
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
