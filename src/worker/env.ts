export interface AppEnv extends Omit<Env, "ENVIRONMENT" | "AI_GATEWAY_ID"> {
	ENVIRONMENT?: string;
	AI_GATEWAY_ID?: string;
	GEMINI_API_KEY?: string;
	WEB_SEARCH_API_KEY?: string;
	LANGFUSE_PUBLIC_KEY?: string;
	LANGFUSE_SECRET_KEY?: string;
	LANGFUSE_BASE_URL?: string;
}
