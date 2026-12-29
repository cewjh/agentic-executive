export interface ScheduledJobWorkflowPayload {
	workspaceId: string;
	jobId: string;
	scheduledForIso: string;
}

export interface AppEnv
	extends Omit<
		Env,
		| "ENVIRONMENT"
		| "AI_GATEWAY_ID"
		| "RL_API"
		| "RL_SESSION"
		| "RL_CHAT_WS"
		| "RL_CHAT_IP"
		| "RL_UPLOAD_WS"
		| "RL_UPLOAD_IP"
		| "WorkspaceHubAgent"
		| "SCHEDULED_JOB_WORKFLOW"
	> {
	ENVIRONMENT?: string;
	AI_GATEWAY_ID?: string;
	SESSION_SECRET?: string;
	GEMINI_API_KEY?: string;
	WEB_SEARCH_API_KEY?: string;
	LANGFUSE_PUBLIC_KEY?: string;
	LANGFUSE_SECRET_KEY?: string;
	LANGFUSE_BASE_URL?: string;
	RL_API?: RateLimit;
	RL_SESSION?: RateLimit;
	RL_CHAT_WS?: RateLimit;
	RL_CHAT_IP?: RateLimit;
	RL_UPLOAD_WS?: RateLimit;
	RL_UPLOAD_IP?: RateLimit;
	WorkspaceHubAgent?: Env["WorkspaceHubAgent"];
	SCHEDULED_JOB_WORKFLOW?: Workflow<ScheduledJobWorkflowPayload>;
}
