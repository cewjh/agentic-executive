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

export interface WorkloadSummary {
	totalActiveTasks: number;
	totalOverdue: number;
	totalOverdueP0: number;
	overloadedCount: number;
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
