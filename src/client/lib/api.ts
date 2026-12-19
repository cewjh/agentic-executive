import type { PluginId } from "../../shared/constants";
import type {
	DeleteUserPreview,
	PluginSummary,
	RemoveUserMode,
	TaskPriority,
	TaskStatus,
	TaskWithDerived,
	UndoResponse,
	User,
	WorkloadResponse,
} from "../../shared/types";

export class ApiError extends Error {
	constructor(
		public readonly status: number,
		public readonly code: string,
	) {
		super(code);
	}
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
	const res = await fetch(url, {
		...init,
		headers: {
			...(init?.body ? { "Content-Type": "application/json" } : {}),
			...init?.headers,
		},
	});
	const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
	if (!res.ok) {
		throw new ApiError(res.status, data?.error ?? `http_${res.status}`);
	}
	return data as T;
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
