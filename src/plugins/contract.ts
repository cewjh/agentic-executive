import type { ToolSet } from "ai";
import type { Locale, PluginId } from "../shared/constants";
import type {
	PluginAvailability,
	PluginCategory,
	PluginToolScope,
	ReplyLanguageMode,
} from "../shared/types";
import type { AppEnv } from "../worker/env";

export type { PluginAvailability, PluginCategory, PluginId, PluginToolScope };

export interface PluginContext {
	env: AppEnv;
	locale: Locale;
	workspaceId?: string;
	replyLanguageMode?: ReplyLanguageMode;
	sessionId?: string;
}

export interface ExecutivePlugin {
	id: PluginId;
	nameKey: string;
	descriptionKey: string;
	category: PluginCategory;
	defaultEnabled: boolean;
	requiredEnvHint?: string;
	checkAvailability(env: AppEnv): PluginAvailability;
	toolScopes: readonly PluginToolScope[];
	createTools(ctx: PluginContext): ToolSet;
}
