import { defineCatalog } from "@json-render/core";
import { schema } from "@json-render/react/schema";
import { z } from "zod";

const ChartToneSchema = z.enum(["accent", "safe", "warn", "danger", "neutral"]);
const MetricToneSchema = z.enum(["neutral", "accent", "safe", "warn", "danger"]);
const CalloutToneSchema = z.enum(["info", "safe", "warn", "danger"]);

/**
 * Shared read-only executive GenUI catalog powered by Vercel json-render.
 * Pure TypeScript + Zod v4 + schema descriptor (zero React/DOM imports) so both
 * the Cloudflare Worker (prompt/stream) and React client (registry/renderer) share
 * one source of truth. Mutating / HITL flows always stay in deterministic server tools.
 */
export const executiveUiCatalog = defineCatalog(schema, {
	components: {
		Card: {
			props: z.object({
				title: z.string(),
				subtitle: z.string().optional(),
			}),
			slots: ["default"],
			description: "Container card for executive visuals, charts, KPIs, or concise briefings.",
		},
		Grid: {
			props: z.object({
				columns: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
				gap: z.enum(["sm", "md"]).optional(),
			}),
			slots: ["default"],
			description: "Responsive multi-column layout grid for metrics or compact cards.",
		},
		Stack: {
			props: z.object({
				direction: z.enum(["vertical", "horizontal"]).optional(),
				gap: z.enum(["sm", "md"]).optional(),
			}),
			slots: ["default"],
			description: "Flex container stacking child elements vertically or horizontally.",
		},
		Metric: {
			props: z.object({
				label: z.string(),
				value: z.string(),
				detail: z.string().optional(),
				tone: MetricToneSchema.optional(),
			}),
			slots: [],
			description: "Single headline KPI tile displaying a grounded number and short context.",
		},
		BarChart: {
			props: z.object({
				title: z.string().optional(),
				subtitle: z.string().optional(),
				unit: z.string().optional(),
				orientation: z.enum(["horizontal", "vertical"]).optional(),
				data: z
					.array(
						z.object({
							label: z.string(),
							value: z.number().finite(),
							tone: ChartToneSchema.optional(),
							note: z.string().optional(),
						}),
					)
					.min(1)
					.max(20),
			}),
			slots: [],
			description:
				"Proportional bar chart for status breakdowns, workload comparisons, hours, or rankings. Prefer horizontal orientation for descriptive labels.",
		},
		DonutChart: {
			props: z.object({
				title: z.string().optional(),
				subtitle: z.string().optional(),
				centerLabel: z.string().optional(),
				centerValue: z.string().optional(),
				unit: z.string().optional(),
				data: z
					.array(
						z.object({
							label: z.string(),
							value: z.number().finite().nonnegative(),
							tone: ChartToneSchema.optional(),
						}),
					)
					.min(1)
					.max(12),
			}),
			slots: [],
			description: "Donut chart showing part-to-whole shares with a legend and centered total.",
		},
		DataTable: {
			props: z.object({
				title: z.string().optional(),
				columns: z.array(z.string()).min(1).max(8),
				rows: z.array(z.array(z.string())).max(30),
			}),
			slots: [],
			description: "Structured compact table for comparisons, metrics, or concise task summaries.",
		},
		Callout: {
			props: z.object({
				title: z.string().optional(),
				message: z.string(),
				tone: CalloutToneSchema.optional(),
			}),
			slots: [],
			description: "Short highlighted executive insight, warning, or risk callout.",
		},
		TaskItem: {
			props: z.object({
				taskId: z.string(),
				taskKey: z.string(),
				title: z.string(),
				status: z.string(),
				priority: z.enum(["p0", "p1", "p2", "p3"]).optional(),
				note: z.string().optional(),
				overdueDays: z.number().int().nonnegative().optional(),
			}),
			slots: [],
			events: ["press"],
			description:
				"Interactive read-only task row when the user asks to browse or inspect specific tasks. Supports on.press -> inspectTask.",
		},
	},
	actions: {
		inspectTask: {
			params: z.object({ taskId: z.string() }),
			description: "Open a task in the Workspace side inspector pane.",
		},
		inspectMember: {
			params: z.object({ userId: z.string() }),
			description: "Open a team member in the Workspace side inspector pane.",
		},
	},
});

export function buildGenUiSystemInstructions(): string {
	return executiveUiCatalog.prompt({
		mode: "inline",
		customRules: [
			"Emit a json-render UI spec ONLY when the user asks for a chart, graph, distribution, visual summary, dashboard, KPI overview, or comparison — or when visualizing structured multi-item data clearly improves scannability.",
			"NEVER draw ASCII or Unicode text charts (such as [████] blocks) inside code blocks; always emit a BarChart or DonutChart via a json-render spec instead.",
			"For casual chat, greetings, short factual answers, or confirmations, respond in plain Markdown text ONLY without emitting any UI spec.",
			"Always ground every chart value and KPI strictly in exact server tool outputs (e.g. workspace_search.summary, workspace_get_member_workload.members) — never manually recount raw task arrays or invent numbers.",
			"Keep specs strictly read-only: never render fake approval, delete, or mutation buttons inside a spec. All state changes must use server tools.",
			"Only include TaskItem rows when the user actually asked to see/list/inspect specific tasks; never dump unrelated task cards when the user asked for a chart or overview.",
			"Wrap charts and KPIs cleanly inside a root Card or Stack, localize all titles/labels/notes into the user's reply language, and pair every visual with a brief 1–2 sentence prose executive summary.",
		],
	});
}
