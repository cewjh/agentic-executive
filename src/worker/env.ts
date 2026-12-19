export interface AppEnv {
	ASSETS: Fetcher;
	AI: Ai;
	DB: D1Database;
	KB_BUCKET: R2Bucket;
	KB_DOCS_INDEX: VectorizeIndex;
	KB_MEMORIES_INDEX: VectorizeIndex;
	KB_INGEST_WORKFLOW: Workflow;
	ExecutiveChatAgent: DurableObjectNamespace;
	ENVIRONMENT?: string;
	AI_GATEWAY_ID?: string;
	GEMINI_API_KEY?: string;
	WEB_SEARCH_API_KEY?: string;
	LANGFUSE_PUBLIC_KEY?: string;
	LANGFUSE_SECRET_KEY?: string;
	LANGFUSE_BASE_URL?: string;
}
