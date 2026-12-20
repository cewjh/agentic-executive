import { tool } from "ai";
import type { Locale } from "../../../shared/constants";
import { compileRenderUiSpec, RenderUiInputSchema } from "../../../shared/genui-catalog";
import type { ReplyLanguageMode } from "../../../shared/types";
import { buildPostRagLanguageAnchor } from "../prompts";

/**
 * Schema-enforced read-only `render_ui` presentation tool.
 * Uses native function-calling Zod v4 schema constraints (Gemini / Gemma 4)
 * and compiles the validated payload into a flat `@json-render/core` `Spec`
 * rendered client-side via `<ExecutiveSpecSurface />`.
 */
export function createRenderUiTool(
	locale: Locale = "en",
	replyLanguageMode: ReplyLanguageMode = "auto",
) {
	return tool({
		description:
			"Render an executive read-only visual card with KPI metrics, bar/donut charts, data tables, callouts, or interactive task rows. Use this whenever the user requests a chart, graph, distribution, visual summary, dashboard, or comparison. Never draw ASCII text charts or raw spec blocks in prose.",
		inputSchema: RenderUiInputSchema,
		execute: async (input) => {
			const spec = compileRenderUiSpec(input);
			return {
				ok: true,
				rendered: true,
				spec,
				languageAnchor: buildPostRagLanguageAnchor(locale, replyLanguageMode),
			};
		},
	});
}
