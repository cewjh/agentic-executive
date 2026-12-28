export const PLUGIN_IDS = ["workspace-hub", "knowledge-hub", "web-research"] as const;
export type PluginId = (typeof PLUGIN_IDS)[number];

export const SUPPORTED_LOCALES = ["en", "tr"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const EMBEDDING_MODEL = "@cf/google/embeddinggemma-2";
export const EMBEDDING_DIMENSIONS = 768;
export const DEFAULT_AI_GATEWAY_ID = "agentic-executive-gw";
export const PRIMARY_CHAT_MODEL = "gemini-3.5-flash-lite";
export const FALLBACK_CHAT_MODEL = "@cf/google/gemma-4-26b-a4b-it";
export const FAST_TEXT_MODEL = "@cf/zai-org/glm-4.7-flash";

export const DEFAULT_WEEKLY_CAPACITY_HOURS = 40;
export const DEFAULT_TASK_ESTIMATED_HOURS = 4;
export const MAX_AGENT_STEPS = 12;

export const DEFAULT_WORKSPACE_ID = "legacy";
export const WORKSPACE_TTL_HOURS = 96;
export const WORKSPACE_TOUCH_INTERVAL_MS = 5 * 60 * 1000;
export const MAX_DAILY_CHAT_TURNS = 50;
export const MAX_DAILY_KB_UPLOADS = 5;
export const MAX_WORKSPACE_KB_DOCS = 5;
export const MAX_DOC_CHUNKS = 30;
export const MAX_WORKSPACE_KB_MEMORIES = 25;
export const MAX_WORKSPACE_TASKS = 50;
export const MAX_WORKSPACE_USERS = 15;
export const MAX_WORKSPACE_THREADS = 5;
export const MAX_CHAT_MESSAGE_CHARS = 4000;
export const MAX_ATTACHMENTS_PER_TURN = 3;
export const GLOBAL_MAX_ACTIVE_VECTORS = 5500;

export const MAX_ACTIVE_SCHEDULES_PER_WORKSPACE = 5;
export const MAX_TOTAL_SCHEDULES_PER_WORKSPACE = 15;
export const MIN_SCHEDULE_INTERVAL_MINUTES = 15;
export const MAX_DAILY_SCHEDULED_RUNS = 20;
export const MAX_SCHEDULED_AGENT_STEPS = 8;
export const SCHEDULE_IDLE_AUTO_PAUSE_HOURS = 24;
export const SCHEDULE_CIRCUIT_BREAKER_FAILURES = 3;
export const SCHEDULE_ONCE_MISFIRE_WINDOW_MS = 60 * 60 * 1000;

export const SUPPORTED_KB_TEXT_EXTENSIONS = [".md", ".txt"] as const;
export const SUPPORTED_KB_RICH_EXTENSIONS = [
	".pdf",
	".docx",
	".xlsx",
	".xls",
	".csv",
	".html",
	".xml",
	".ods",
	".odt",
	".png",
	".jpg",
	".jpeg",
	".webp",
] as const;
export const UNSUPPORTED_KB_EXTENSIONS = [".pptx", ".ppt"] as const;

export const MAX_KB_TEXT_PDF_BYTES = 4 * 1024 * 1024;
export const MAX_KB_RICH_BYTES = 4 * 1024 * 1024;
