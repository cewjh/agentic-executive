import { autoFixSpec, defineCatalog, type Spec, validateSpec } from "@json-render/core";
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

const RESERVED_ELEMENT_KEYS = new Set([
	"type",
	"props",
	"children",
	"slots",
	"on",
	"visible",
	"repeat",
	"watch",
]);

/**
 * Flat, non-recursive Zod v4 input schema for the schema-enforced `render_ui` tool.
 * Uses zero `$ref` or recursive unions so Gemini and Workers AI Gemma 4 enforce the
 * structure via native function-calling constrained decoding (no raw RFC 6902 JSONL drift).
 */
export const RenderUiInputSchema = z
	.object({
		title: z.string().min(1).max(160),
		subtitle: z.string().max(240).optional(),
		metrics: z
			.array(
				z.object({
					label: z.string().min(1).max(80),
					value: z.string().min(1).max(40),
					detail: z.string().max(120).optional(),
					tone: MetricToneSchema.optional(),
				}),
			)
			.max(8)
			.optional(),
		barCharts: z
			.array(
				z.object({
					title: z.string().max(120).optional(),
					subtitle: z.string().max(200).optional(),
					unit: z.string().max(24).optional(),
					orientation: z.enum(["horizontal", "vertical"]).optional(),
					data: z
						.array(
							z.object({
								label: z.string().min(1).max(80),
								value: z.number().finite(),
								tone: ChartToneSchema.optional(),
								note: z.string().max(120).optional(),
							}),
						)
						.min(1)
						.max(20),
				}),
			)
			.max(4)
			.optional(),
		donutCharts: z
			.array(
				z.object({
					title: z.string().max(120).optional(),
					subtitle: z.string().max(200).optional(),
					centerLabel: z.string().max(40).optional(),
					centerValue: z.string().max(32).optional(),
					unit: z.string().max(24).optional(),
					data: z
						.array(
							z.object({
								label: z.string().min(1).max(80),
								value: z.number().finite().nonnegative(),
								tone: ChartToneSchema.optional(),
							}),
						)
						.min(1)
						.max(12),
				}),
			)
			.max(4)
			.optional(),
		tables: z
			.array(
				z.object({
					title: z.string().max(120).optional(),
					columns: z.array(z.string().min(1)).min(1).max(8),
					rows: z.array(z.array(z.string())).max(30),
				}),
			)
			.max(3)
			.optional(),
		callouts: z
			.array(
				z.object({
					title: z.string().max(120).optional(),
					message: z.string().min(1).max(500),
					tone: CalloutToneSchema.optional(),
				}),
			)
			.max(3)
			.optional(),
		tasks: z
			.array(
				z.object({
					taskId: z.string().min(1),
					taskKey: z.string().min(1),
					title: z.string().min(1).max(200),
					status: z.string().min(1),
					priority: z.enum(["p0", "p1", "p2", "p3"]).optional(),
					note: z.string().max(160).optional(),
					overdueDays: z.number().int().nonnegative().optional(),
				}),
			)
			.max(12)
			.optional(),
	})
	.refine(
		(v) =>
			(v.metrics?.length ?? 0) +
				(v.barCharts?.length ?? 0) +
				(v.donutCharts?.length ?? 0) +
				(v.tables?.length ?? 0) +
				(v.callouts?.length ?? 0) +
				(v.tasks?.length ?? 0) >
			0,
		{
			message:
				"Provide at least one visual section (metrics, barCharts, donutCharts, tables, callouts, or tasks).",
		},
	);

export type RenderUiInput = z.infer<typeof RenderUiInputSchema>;

/**
 * Compile a validated `RenderUiInput` into a strictly valid flat `@json-render/core` `Spec`.
 */
export function compileRenderUiSpec(input: RenderUiInput): Spec {
	const elements: Spec["elements"] = {};
	const rootChildren: string[] = [];

	if (input.metrics && input.metrics.length > 0) {
		const metricIds: string[] = [];
		for (let i = 0; i < input.metrics.length; i += 1) {
			const metric = input.metrics[i];
			if (!metric) continue;
			const id = `metric-${i}`;
			metricIds.push(id);
			elements[id] = {
				type: "Metric",
				props: {
					label: metric.label,
					value: metric.value,
					...(metric.detail !== undefined ? { detail: metric.detail } : {}),
					...(metric.tone !== undefined ? { tone: metric.tone } : {}),
				},
				children: [],
			};
		}
		const columns = Math.min(4, Math.max(1, metricIds.length)) as 1 | 2 | 3 | 4;
		elements["metrics-grid"] = {
			type: "Grid",
			props: { columns, gap: "sm" },
			children: metricIds,
		};
		rootChildren.push("metrics-grid");
	}

	if (input.barCharts) {
		for (let i = 0; i < input.barCharts.length; i += 1) {
			const chart = input.barCharts[i];
			if (!chart) continue;
			const id = `bar-${i}`;
			elements[id] = {
				type: "BarChart",
				props: {
					...(chart.title !== undefined ? { title: chart.title } : {}),
					...(chart.subtitle !== undefined ? { subtitle: chart.subtitle } : {}),
					...(chart.unit !== undefined ? { unit: chart.unit } : {}),
					...(chart.orientation !== undefined ? { orientation: chart.orientation } : {}),
					data: chart.data,
				},
				children: [],
			};
			rootChildren.push(id);
		}
	}

	if (input.donutCharts) {
		for (let i = 0; i < input.donutCharts.length; i += 1) {
			const chart = input.donutCharts[i];
			if (!chart) continue;
			const id = `donut-${i}`;
			elements[id] = {
				type: "DonutChart",
				props: {
					...(chart.title !== undefined ? { title: chart.title } : {}),
					...(chart.subtitle !== undefined ? { subtitle: chart.subtitle } : {}),
					...(chart.centerLabel !== undefined ? { centerLabel: chart.centerLabel } : {}),
					...(chart.centerValue !== undefined ? { centerValue: chart.centerValue } : {}),
					...(chart.unit !== undefined ? { unit: chart.unit } : {}),
					data: chart.data,
				},
				children: [],
			};
			rootChildren.push(id);
		}
	}

	if (input.tables) {
		for (let i = 0; i < input.tables.length; i += 1) {
			const table = input.tables[i];
			if (!table) continue;
			const id = `table-${i}`;
			elements[id] = {
				type: "DataTable",
				props: {
					...(table.title !== undefined ? { title: table.title } : {}),
					columns: table.columns,
					rows: table.rows,
				},
				children: [],
			};
			rootChildren.push(id);
		}
	}

	if (input.callouts) {
		for (let i = 0; i < input.callouts.length; i += 1) {
			const callout = input.callouts[i];
			if (!callout) continue;
			const id = `callout-${i}`;
			elements[id] = {
				type: "Callout",
				props: {
					...(callout.title !== undefined ? { title: callout.title } : {}),
					message: callout.message,
					...(callout.tone !== undefined ? { tone: callout.tone } : {}),
				},
				children: [],
			};
			rootChildren.push(id);
		}
	}

	if (input.tasks) {
		for (let i = 0; i < input.tasks.length; i += 1) {
			const task = input.tasks[i];
			if (!task) continue;
			const id = `task-${i}`;
			elements[id] = {
				type: "TaskItem",
				props: {
					taskId: task.taskId,
					taskKey: task.taskKey,
					title: task.title,
					status: task.status,
					...(task.priority !== undefined ? { priority: task.priority } : {}),
					...(task.note !== undefined ? { note: task.note } : {}),
					...(task.overdueDays !== undefined ? { overdueDays: task.overdueDays } : {}),
				},
				children: [],
				on: {
					press: {
						action: "inspectTask",
						params: { taskId: task.taskId },
					},
				},
			};
			rootChildren.push(id);
		}
	}

	elements["root-card"] = {
		type: "Card",
		props: {
			title: input.title,
			...(input.subtitle !== undefined ? { subtitle: input.subtitle } : {}),
		},
		children: rootChildren,
	};

	const spec: Spec = {
		root: "root-card",
		elements,
	};

	const validation = validateSpec(spec);
	if (!validation.valid) {
		const details = validation.issues
			.filter((issue) => issue.severity === "error")
			.map((issue) => issue.message)
			.join("; ");
		throw new Error(`Invalid compiled render_ui spec: ${details || "unknown error"}`);
	}

	return spec;
}

/**
 * Normalize legacy inline `json-render` specs where fast models omitted the `props` wrapper
 * (flattening component fields directly onto the element object) or omitted `children: []`.
 */
export function normalizeExecutiveSpec(spec: Spec): Spec {
	const rawElements = spec?.elements && typeof spec.elements === "object" ? spec.elements : {};
	const normalizedElements: Spec["elements"] = {};

	for (const [key, rawEl] of Object.entries(rawElements)) {
		if (!rawEl || typeof rawEl !== "object") continue;
		const record = rawEl as unknown as Record<string, unknown>;
		const existingProps =
			record.props && typeof record.props === "object" && !Array.isArray(record.props)
				? (record.props as Record<string, unknown>)
				: undefined;
		const liftedProps: Record<string, unknown> = {};
		const cleaned: Record<string, unknown> = {};

		for (const [propKey, propVal] of Object.entries(record)) {
			if (RESERVED_ELEMENT_KEYS.has(propKey)) {
				cleaned[propKey] = propVal;
			} else {
				liftedProps[propKey] = propVal;
			}
		}

		const hasExistingProps = existingProps !== undefined && Object.keys(existingProps).length > 0;
		const hasLiftedProps = Object.keys(liftedProps).length > 0;

		if (!hasExistingProps && hasLiftedProps) {
			cleaned.props = liftedProps;
		} else {
			cleaned.props = existingProps ?? {};
		}

		if (!Array.isArray(cleaned.children)) {
			cleaned.children = [];
		}

		normalizedElements[key] = cleaned as unknown as Spec["elements"][string];
	}

	const normalized: Spec = {
		...spec,
		elements: normalizedElements,
	};

	return autoFixSpec(normalized).spec;
}

export function buildGenUiSystemInstructions(): string {
	return [
		"VISUAL UI & CHARTING (render_ui TOOL):",
		"- Whenever the user asks for a chart, graph, distribution, visual summary, dashboard, KPI overview, or structured comparison, call the read-only render_ui tool (sections: metrics, barCharts, donutCharts, tables, callouts, tasks).",
		"- NEVER draw ASCII or Unicode text charts (such as [████] blocks) in code blocks, and NEVER write raw ```spec JSONL blocks in prose — always call render_ui instead.",
		"- For casual chat, greetings, short factual answers, or confirmations, respond in plain Markdown text ONLY without calling render_ui.",
		"- Ground every chart value and KPI strictly in exact server tool outputs (e.g. workspace_search.summary, workspace_get_member_workload.members) — never manually recount raw task arrays or invent numbers.",
		"- Keep render_ui strictly read-only (never simulate approvals, deletes, or mutations). Include tasks only when the user actually asked to see, list, or inspect specific tasks.",
		"- After calling render_ui, write a concise 1–2 sentence executive takeaway in the user's reply language without repeating every chart value as a long list.",
	].join("\n");
}
