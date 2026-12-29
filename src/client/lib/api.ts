import type { PluginId } from "../../shared/constants";
import type {
	ChatAttachmentRef,
	CreateScheduleInput,
	DeleteUserPreview,
	ExecutedActionReceipt,
	InboxItem,
	InboxItemKind,
	InboxItemStatus,
	JobRun,
	KbDocument,
	KbDocumentChunk,
	KbDocumentStatus,
	KbMemory,
	KbMemoryKind,
	KbMemoryStatus,
	KbSearchResult,
	KbUploadResponse,
	MemorySaveResponse,
	PluginSummary,
	RemoveUserMode,
	ScheduledJob,
	ScheduleTriggerType,
	SessionInfo,
	TaskPriority,
	TaskStatus,
	TaskWithDerived,
	UndoResponse,
	UpdateScheduleInput,
	User,
	WorkloadResponse,
} from "../../shared/types";

export class ApiError extends Error {
	constructor(
		public readonly status: number,
		public readonly code: string,
		public readonly retryAfterSec?: number,
	) {
		super(code);
	}
}

function parseRetryAfterSec(res: Response, bodyRetryAfter: unknown): number | undefined {
	if (typeof bodyRetryAfter === "number" && Number.isFinite(bodyRetryAfter)) {
		return Math.max(0, Math.ceil(bodyRetryAfter));
	}
	const header = res.headers.get("Retry-After");
	if (header) {
		const parsed = Number(header);
		if (Number.isFinite(parsed)) {
			return Math.max(0, Math.ceil(parsed));
		}
	}
	return undefined;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
	const res = await fetch(url, {
		credentials: "same-origin",
		...init,
		headers: {
			...(init?.body ? { "Content-Type": "application/json" } : {}),
			...init?.headers,
		},
	});
	const data = (await res.json().catch(() => null)) as
		| (T & { error?: string; retryAfterSec?: unknown })
		| null;
	if (!res.ok) {
		throw new ApiError(
			res.status,
			data?.error ?? `http_${res.status}`,
			parseRetryAfterSec(res, data?.retryAfterSec),
		);
	}
	return data as T;
}

// --- Session API ---

let inFlightSession: Promise<SessionInfo> | null = null;

export async function fetchSession(): Promise<SessionInfo> {
	if (inFlightSession) {
		return inFlightSession;
	}
	inFlightSession = requestJson<SessionInfo>("/api/session").finally(() => {
		inFlightSession = null;
	});
	return inFlightSession;
}

export async function resetSession(threadIds?: string[]): Promise<SessionInfo> {
	return requestJson<SessionInfo>("/api/session/reset", {
		method: "POST",
		body: threadIds && threadIds.length > 0 ? JSON.stringify({ threadIds }) : undefined,
	});
}

export async function fetchPlugins(): Promise<PluginSummary[]> {
	const data = await requestJson<{ plugins: PluginSummary[] }>("/api/plugins");
	return data.plugins;
}

export async function togglePlugin(id: PluginId, enabled: boolean): Promise<PluginSummary> {
	const data = await requestJson<{ plugin: PluginSummary }>(
		`/api/plugins/${encodeURIComponent(id)}`,
		{
			method: "PATCH",
			body: JSON.stringify({ enabled }),
		},
	);
	return data.plugin;
}

export async function fetchUsers(): Promise<User[]> {
	const data = await requestJson<{ users: User[] }>("/api/workspace/users");
	return data.users;
}

export interface CreateUserPayload {
	name: string;
	email: string;
	role: string;
	department: string;
	weeklyCapacityHours: number;
}

export async function createUser(
	payload: CreateUserPayload,
): Promise<{ user: User; auditId: string }> {
	return requestJson<{ user: User; auditId: string }>("/api/workspace/users", {
		method: "POST",
		body: JSON.stringify(payload),
	});
}

export async function updateUser(
	id: string,
	payload: Partial<CreateUserPayload>,
): Promise<{ user: User; auditId: string }> {
	return requestJson<{ user: User; auditId: string }>(
		`/api/workspace/users/${encodeURIComponent(id)}`,
		{
			method: "PATCH",
			body: JSON.stringify(payload),
		},
	);
}

export async function fetchUserDeletePreview(id: string): Promise<DeleteUserPreview> {
	return requestJson<DeleteUserPreview>(
		`/api/workspace/users/${encodeURIComponent(id)}/delete-preview`,
	);
}

export async function removeUser(
	id: string,
	payload: { mode: RemoveUserMode; reassignToUserId?: string },
): Promise<{ user: User; affectedTaskIds: string[]; auditId: string; reversible: boolean }> {
	return requestJson(`/api/workspace/users/${encodeURIComponent(id)}/remove`, {
		method: "POST",
		body: JSON.stringify(payload),
	});
}

export interface TaskQueryParams {
	status?: TaskStatus;
	priority?: TaskPriority;
	assigneeId?: string;
	overdueOnly?: boolean;
	q?: string;
}

export async function fetchTasks(params: TaskQueryParams = {}): Promise<TaskWithDerived[]> {
	const qs = new URLSearchParams();
	if (params.status) qs.set("status", params.status);
	if (params.priority) qs.set("priority", params.priority);
	if (params.assigneeId) qs.set("assigneeId", params.assigneeId);
	if (params.overdueOnly) qs.set("overdueOnly", "true");
	if (params.q?.trim()) qs.set("q", params.q.trim());
	const suffix = qs.toString() ? `?${qs.toString()}` : "";
	const data = await requestJson<{ tasks: TaskWithDerived[] }>(`/api/workspace/tasks${suffix}`);
	return data.tasks;
}

export interface CreateTaskPayload {
	title: string;
	description?: string;
	status: TaskStatus;
	priority: TaskPriority;
	assigneeId: string | null;
	estimatedHours: number;
	dueDate: string | null;
}

export async function createTask(
	payload: CreateTaskPayload,
): Promise<{ task: TaskWithDerived; auditId: string }> {
	return requestJson("/api/workspace/tasks", {
		method: "POST",
		body: JSON.stringify(payload),
	});
}

export async function updateTask(
	id: string,
	payload: Partial<CreateTaskPayload>,
): Promise<{ task: TaskWithDerived; auditId: string }> {
	return requestJson(`/api/workspace/tasks/${encodeURIComponent(id)}`, {
		method: "PATCH",
		body: JSON.stringify(payload),
	});
}

export async function deleteTask(id: string): Promise<{ task: TaskWithDerived; auditId: string }> {
	return requestJson(`/api/workspace/tasks/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function fetchWorkload(): Promise<WorkloadResponse> {
	return requestJson<WorkloadResponse>("/api/workspace/workload");
}

export async function undoAuditAction(auditId: string): Promise<UndoResponse> {
	return requestJson<UndoResponse>(`/api/workspace/undo/${encodeURIComponent(auditId)}`, {
		method: "POST",
	});
}

// --- Knowledge Hub API ---

export async function fetchKbDocuments(
	params: { status?: KbDocumentStatus; q?: string } = {},
): Promise<KbDocument[]> {
	const qs = new URLSearchParams();
	if (params.status) qs.set("status", params.status);
	if (params.q?.trim()) qs.set("q", params.q.trim());
	const suffix = qs.toString() ? `?${qs.toString()}` : "";
	const data = await requestJson<{ documents: KbDocument[] }>(`/api/kb/documents${suffix}`);
	return data.documents;
}

export async function uploadKbDocument(
	file: File,
	title?: string,
	docFamilyId?: string,
): Promise<KbUploadResponse> {
	const form = new FormData();
	form.append("file", file);
	if (title?.trim()) form.append("title", title.trim());
	if (docFamilyId?.trim()) form.append("docFamilyId", docFamilyId.trim());
	const res = await fetch("/api/kb/documents", {
		method: "POST",
		credentials: "same-origin",
		body: form,
	});
	const data = (await res.json().catch(() => null)) as
		| (KbUploadResponse & { error?: string; retryAfterSec?: unknown })
		| null;
	if (!res.ok) {
		throw new ApiError(
			res.status,
			data?.error ?? `http_${res.status}`,
			parseRetryAfterSec(res, data?.retryAfterSec),
		);
	}
	return data as KbUploadResponse;
}

export async function fetchKbDocumentDetail(
	id: string,
): Promise<{ document: KbDocument; chunks: KbDocumentChunk[] }> {
	return requestJson(`/api/kb/documents/${encodeURIComponent(id)}`);
}

export async function deleteKbDocument(
	id: string,
): Promise<{ document: KbDocument; auditId: string; deletedChunkCount: number }> {
	return requestJson(`/api/kb/documents/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function fetchKbMemories(
	params: { status?: KbMemoryStatus; kind?: KbMemoryKind; q?: string } = {},
): Promise<KbMemory[]> {
	const qs = new URLSearchParams();
	if (params.status) qs.set("status", params.status);
	if (params.kind) qs.set("kind", params.kind);
	if (params.q?.trim()) qs.set("q", params.q.trim());
	const suffix = qs.toString() ? `?${qs.toString()}` : "";
	const data = await requestJson<{ memories: KbMemory[] }>(`/api/kb/memories${suffix}`);
	return data.memories;
}

export async function createKbMemory(payload: {
	kind: KbMemoryKind;
	content: string;
	source?: string;
}): Promise<MemorySaveResponse> {
	return requestJson<MemorySaveResponse>("/api/kb/memories", {
		method: "POST",
		body: JSON.stringify(payload),
	});
}

export async function updateKbMemory(
	id: string,
	payload: { kind?: KbMemoryKind; content?: string },
): Promise<{ memory: KbMemory; auditId: string }> {
	return requestJson(`/api/kb/memories/${encodeURIComponent(id)}`, {
		method: "PATCH",
		body: JSON.stringify(payload),
	});
}

export async function resolveKbConflict(
	id: string,
	resolution: "replace_old" | "keep_both" | "cancel",
): Promise<{ memory: KbMemory; auditId: string }> {
	return requestJson(`/api/kb/memories/${encodeURIComponent(id)}/resolve-conflict`, {
		method: "POST",
		body: JSON.stringify({ resolution }),
	});
}

export async function deleteKbMemory(id: string): Promise<{ memory: KbMemory; auditId: string }> {
	return requestJson(`/api/kb/memories/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function undoKbAuditAction(auditId: string): Promise<UndoResponse> {
	return requestJson<UndoResponse>(`/api/kb/undo/${encodeURIComponent(auditId)}`, {
		method: "POST",
	});
}

export async function searchKb(query: string): Promise<KbSearchResult> {
	return requestJson<KbSearchResult>("/api/kb/search", {
		method: "POST",
		body: JSON.stringify({ query }),
	});
}

// --- Chat Attachments API ---

export async function uploadChatAttachment(
	sessionId: string,
	file: File,
): Promise<ChatAttachmentRef> {
	const form = new FormData();
	form.append("sessionId", sessionId);
	form.append("file", file);
	const res = await fetch("/api/chat/attachments", {
		method: "POST",
		credentials: "same-origin",
		body: form,
	});
	const data = (await res.json().catch(() => null)) as
		| (ChatAttachmentRef & { error?: string; retryAfterSec?: unknown })
		| null;
	if (!res.ok) {
		throw new ApiError(
			res.status,
			data?.error ?? `http_${res.status}`,
			parseRetryAfterSec(res, data?.retryAfterSec),
		);
	}
	return data as ChatAttachmentRef;
}

export async function deleteChatAttachment(sessionId: string, fileId: string): Promise<void> {
	await requestJson<{ ok: boolean }>(
		`/api/chat/attachments/${encodeURIComponent(sessionId)}/${encodeURIComponent(fileId)}`,
		{ method: "DELETE" },
	);
}

// --- Scheduled Automations API ---

export interface ScheduleRunResult {
	status: "missing" | "deduplicated" | "completed" | "skipped" | "failed";
	runId?: string;
	inboxItemId?: string;
	triggerType: ScheduleTriggerType;
	summaryMarkdown?: string;
	actions?: ExecutedActionReceipt[];
	skipped?: boolean;
	skipReason?: string | null;
	errorCode?: string | null;
	errorMessage?: string | null;
	autoPaused?: boolean;
}

export async function fetchSchedules(): Promise<ScheduledJob[]> {
	const data = await requestJson<{ ok: true; jobs: ScheduledJob[] }>("/api/schedules");
	return data.jobs;
}

export async function createSchedule(input: CreateScheduleInput): Promise<ScheduledJob> {
	const data = await requestJson<{ ok: true; job: ScheduledJob }>("/api/schedules", {
		method: "POST",
		body: JSON.stringify(input),
	});
	return data.job;
}

export async function fetchScheduleDetail(
	id: string,
): Promise<{ job: ScheduledJob; runs: JobRun[] }> {
	const data = await requestJson<{ ok: true; job: ScheduledJob; runs: JobRun[] }>(
		`/api/schedules/${encodeURIComponent(id)}`,
	);
	return { job: data.job, runs: data.runs };
}

export async function updateSchedule(
	id: string,
	patch: UpdateScheduleInput,
): Promise<ScheduledJob> {
	const data = await requestJson<{ ok: true; job: ScheduledJob }>(
		`/api/schedules/${encodeURIComponent(id)}`,
		{
			method: "PATCH",
			body: JSON.stringify(patch),
		},
	);
	return data.job;
}

export async function deleteSchedule(id: string): Promise<string> {
	const data = await requestJson<{ ok: true; id: string }>(
		`/api/schedules/${encodeURIComponent(id)}`,
		{ method: "DELETE" },
	);
	return data.id;
}

export async function runScheduleNow(id: string, dryRun = false): Promise<ScheduleRunResult> {
	const data = await requestJson<{ ok: true; result: ScheduleRunResult }>(
		`/api/schedules/${encodeURIComponent(id)}/run`,
		{
			method: "POST",
			body: JSON.stringify({ dryRun }),
		},
	);
	return data.result;
}

// --- Executive Inbox API ---

export interface InboxQueryParams {
	status?: InboxItemStatus | "all";
	kind?: InboxItemKind | "all";
	limit?: number;
}

export interface InboxListResponse {
	items: InboxItem[];
	counts: {
		unreadPassive: number;
		unreadAlert: number;
	};
}

export async function fetchInboxItems(params: InboxQueryParams = {}): Promise<InboxListResponse> {
	const qs = new URLSearchParams();
	if (params.status) qs.set("status", params.status);
	if (params.kind) qs.set("kind", params.kind);
	if (params.limit !== undefined) qs.set("limit", String(params.limit));
	const suffix = qs.toString() ? `?${qs.toString()}` : "";
	const data = await requestJson<{
		ok: true;
		items: InboxItem[];
		counts: { unreadPassive: number; unreadAlert: number };
	}>(`/api/inbox${suffix}`);
	return { items: data.items, counts: data.counts };
}

export async function updateInboxItemStatus(
	id: string,
	status: InboxItemStatus,
): Promise<InboxItem> {
	const data = await requestJson<{ ok: true; item: InboxItem }>(
		`/api/inbox/${encodeURIComponent(id)}`,
		{
			method: "PATCH",
			body: JSON.stringify({ status }),
		},
	);
	return data.item;
}

export async function markAllInboxRead(): Promise<void> {
	await requestJson<{ ok: true }>("/api/inbox/mark-all-read", {
		method: "POST",
	});
}
