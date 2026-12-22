import type { Locale, PluginId } from "./constants";

export type TaskStatus = "backlog" | "todo" | "in_progress" | "in_review" | "done" | "cancelled";
export type TaskPriority = "p0" | "p1" | "p2" | "p3";
export type UserStatus = "active" | "archived" | "deleted";
export type RecordState = "active" | "deleted";

export type KbDocumentStatus = "indexing" | "active" | "superseded" | "deleted" | "failed";
export type KbMemoryKind = "fact" | "preference" | "rule" | "episode";
export type KbMemoryStatus = "active" | "pending_conflict" | "superseded" | "deleted";

export type HitlTier = 0 | 1 | 2 | 3;
export type HitlDecision = "not-applicable" | "approved" | "user-approval";

export type WorkloadBand = "available" | "near_capacity" | "overloaded" | "critical";

export interface NeutralMessage {
	code: string;
	params: Record<string, string | number | boolean>;
}

export interface User {
	id: string;
	name: string;
	email: string;
	role: string;
	department: string;
	weeklyCapacityHours: number;
	avatarInitials: string;
	status: UserStatus;
	createdAt: string;
	updatedAt: string;
}

export interface Task {
	id: string;
	key: string;
	title: string;
	description: string;
	status: TaskStatus;
	priority: TaskPriority;
	assigneeId: string | null;
	estimatedHours: number;
	dueDate: string | null;
	recordState: RecordState;
	createdAt: string;
	updatedAt: string;
}

export interface TaskWithDerived extends Task {
	isOverdue: boolean;
	daysOverdue: number;
}

export interface MemberWorkload {
	userId: string;
	weeklyCapacityHours: number;
	activeHours: number;
	activeTaskCount: number;
	overdueCount: number;
	overdueP0Count: number;
	workloadPct: number;
	band: WorkloadBand;
}

export interface StarterSkill {
	id: string;
	titleKey: string;
	promptKey: string;
	mode: "instant_briefing" | "composer_template";
	requiredPlugins: readonly PluginId[];
}

export interface ApiHealth {
	ok: boolean;
	env: string;
	db: boolean;
	locale?: Locale;
}

export type PluginAvailability =
	{ status: "ready" } | { status: "missing_api_key"; envVar: string; messageCode: string };

export interface PluginToolScope {
	name: string;
	riskTier: HitlTier;
}

export type PluginCategory = "operations" | "knowledge" | "research";

export interface PluginSummary {
	id: PluginId;
	nameKey: string;
	descriptionKey: string;
	category: PluginCategory;
	enabled: boolean;
	availability: PluginAvailability;
	toolScopes: readonly PluginToolScope[];
	updatedAt: string;
}

export type RemoveUserMode = "reassign_and_archive" | "archive_only" | "hard_delete";

export interface DeleteUserPreview {
	user: User;
	activeTaskCount: number;
	overdueP0Tasks: TaskWithDerived[];
	totalEstimatedHours: number;
	suggestedReassignees: Array<MemberWorkload & { user: User }>;
}

export interface BulkRemoveMemberPreviewItem {
	id: string;
	name: string;
	activeTaskCount: number;
	totalEstimatedHours: number;
	overdueP0Count: number;
}

export interface BulkRemoveUsersPreview {
	members: BulkRemoveMemberPreviewItem[];
	activeTaskCount: number;
	totalEstimatedHours: number;
	overdueP0Tasks: TaskWithDerived[];
	missingPreviewCount: number;
}

export interface WorkloadSummary {
	totalActiveTasks: number;
	totalOverdue: number;
	totalOverdueP0: number;
	overloadedCount: number;
}

export interface WorkspaceTaskSummary {
	totalTasks: number;
	activeTasks: number;
	overdueCount: number;
	overdueP0Count: number;
	totalEstimatedHours: number;
	byStatus: Record<TaskStatus, number>;
	byPriority: Record<TaskPriority, number>;
}

export interface WorkspaceMemberSummary {
	totalUsers: number;
	activeUsers: number;
	archivedUsers: number;
	deletedUsers: number;
	maxActiveUsers: number;
	remainingUserCapacity: number;
}

export interface BulkTaskUpdateItem {
	taskId: string;
	status?: TaskStatus;
	priority?: TaskPriority;
	assigneeId?: string | null;
}

export interface WorkloadResponse {
	members: Array<MemberWorkload & { user: User }>;
	summary: WorkloadSummary;
}

export interface UndoResponse {
	ok: true;
	auditId: string;
	entityType: string;
	entityId: string;
	action: string;
}

export interface KbDocument {
	id: string;
	docFamilyId: string;
	versionOrdinal: number;
	title: string;
	summary: string | null;
	filename: string;
	mimeType: string;
	sizeBytes: number;
	r2Key: string;
	contentHash: string;
	chunkCount: number;
	workflowId: string | null;
	status: KbDocumentStatus;
	errorCode: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface KbDocumentChunk {
	id: string;
	documentId: string;
	chunkIndex: number;
	content: string;
	heading: string | null;
	tokenEstimate: number;
	status: "active" | "superseded" | "deleted";
	createdAt: string;
}

export interface KbMemory {
	id: string;
	kind: KbMemoryKind;
	content: string;
	contentHash: string;
	source: string;
	supersedesId: string | null;
	conflictWithId: string | null;
	status: KbMemoryStatus;
	expiresAt: string | null;
	createdAt: string;
	updatedAt: string;
	lastUsedAt: string | null;
}

export interface KbUploadResponse {
	document: KbDocument;
	workflowId: string;
	duplicate?: boolean;
}

export interface KbIngestEvent {
	type:
		| "step_started"
		| "step_completed"
		| "step_errored"
		| "workflow_completed"
		| "workflow_errored"
		| "workflow_terminated";
	step?: "extract" | "chunk" | "embed" | "finalize";
	eventId: number;
	errorCode?: string;
}

export interface KbSearchResult {
	docs: Array<{
		chunkId: string;
		documentId: string;
		title: string;
		heading: string | null;
		content: string;
		score: number;
	}>;
	memories: Array<{
		id: string;
		kind: KbMemoryKind;
		content: string;
		source: string;
		score: number;
	}>;
}

export type MemoryConflictOutcome = "NOOP" | "ADD" | "SUPERSEDE" | "CONFLICT";

export interface MemorySaveResponse {
	outcome: MemoryConflictOutcome;
	memory: KbMemory;
	auditId?: string;
	conflictCandidates?: KbMemory[];
}

export type ReplyLanguageMode = "auto" | "always_tr" | "always_en";
export type PrivacyMode = "standard" | "zdr";

export interface ChatAttachmentRef {
	fileId: string;
	r2Key: string;
	filename: string;
	mimeType: string;
	sizeBytes: number;
}

export interface HitlApprovalPayload {
	tier: 2 | 3;
	code: string;
	params: Record<string, string | number | boolean>;
	preview?: unknown;
}

export interface WorkspaceQuota {
	day: string; // YYYY-MM-DD (UTC)
	chatTurnsUsed: number;
	chatTurnsLimit: number;
	kbUploadsUsed: number;
	kbUploadsLimit: number;
	resetAt: string; // ISO UTC midnight of next day
}

export interface WorkspaceLimits {
	ttlHours: number;
	maxKbDocs: number;
	maxDocChunks: number;
	maxKbFileBytes: number;
	maxKbMemories: number;
	maxTasks: number;
	maxUsers: number;
	maxThreads: number;
	maxMessageChars: number;
	maxAttachmentsPerTurn: number;
}

export interface SessionInfo {
	workspaceId: string;
	createdAt: string;
	expiresAt: string;
	quota: WorkspaceQuota;
	limits: WorkspaceLimits;
	isNew?: boolean;
}

export interface ChatLimitNotice {
	code:
		| "RATE_LIMITED"
		| "DAILY_CHAT_QUOTA_EXCEEDED"
		| "DEMO_CAPACITY_REACHED"
		| "MESSAGE_TOO_LONG"
		| "TOO_MANY_ATTACHMENTS"
		| "TOOL_CALL_FAILED";
	retryAfterSec?: number;
	resetAt?: string;
	used?: number;
	limit?: number;
}

export interface ExecutiveAgentState {
	locale: Locale;
	replyLanguageMode: ReplyLanguageMode;
	privacyMode: PrivacyMode;
	quota?: WorkspaceQuota;
}
