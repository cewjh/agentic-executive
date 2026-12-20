import { pipeJsonRender, SPEC_DATA_PART_TYPE, type Spec, validateSpec } from "@json-render/core";
import { buildSpecFromParts, type DataPart } from "@json-render/react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ExecutiveSpecSurface } from "../../src/client/features/chat/genui/ExecutiveUiRegistry";
import {
	buildGenUiSystemInstructions,
	compileRenderUiSpec,
	normalizeExecutiveSpec,
	RenderUiInputSchema,
} from "../../src/shared/genui-catalog";

async function collectPipeChunks(chunks: Array<Record<string, unknown>>) {
	const input = new ReadableStream<Record<string, unknown>>({
		start(controller) {
			for (const chunk of chunks) {
				controller.enqueue(chunk);
			}
			controller.close();
		},
	});
	const reader = pipeJsonRender(input).getReader();
	const out: Array<Record<string, unknown>> = [];
	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		out.push(value);
	}
	return out;
}

describe("json-render catalog, pipeJsonRender & ExecutiveSpecSurface", () => {
	it("generates concise render_ui tool instructions with ASCII and raw spec bans", () => {
		const instructions = buildGenUiSystemInstructions();
		for (const term of [
			"render_ui",
			"metrics",
			"barCharts",
			"donutCharts",
			"tables",
			"callouts",
			"tasks",
		]) {
			expect(instructions).toContain(term);
		}
		expect(instructions).toContain("NEVER draw ASCII or Unicode text charts");
		expect(instructions).toContain("NEVER write raw ```spec JSONL blocks");
	});

	it("validates RenderUiInputSchema and compiles a valid flat Spec with wired TaskItem action", () => {
		const emptyCheck = RenderUiInputSchema.safeParse({ title: "Empty Card" });
		expect(emptyCheck.success).toBe(false);

		const parsed = RenderUiInputSchema.parse({
			title: "Executive Snapshot",
			subtitle: "Live D1 numbers",
			metrics: [
				{ label: "Total Tasks", value: "12", detail: "11 active", tone: "accent" },
				{ label: "Overdue P0", value: "2", detail: "Deniz Kaya", tone: "danger" },
			],
			barCharts: [
				{
					title: "Status Distribution",
					orientation: "horizontal",
					data: [
						{ label: "Todo", value: 8, tone: "accent" },
						{ label: "Done", value: 1, tone: "safe" },
					],
				},
			],
			donutCharts: [
				{
					title: "Priority Split",
					centerLabel: "Total",
					data: [
						{ label: "P0", value: 3, tone: "danger" },
						{ label: "P1", value: 6, tone: "warn" },
					],
				},
			],
			tables: [
				{
					title: "Overdue P0",
					columns: ["Key", "Title"],
					rows: [["ENG-42", "API Auth Migration"]],
				},
			],
			callouts: [{ title: "Risk", message: "Focus on P0 queue.", tone: "warn" }],
			tasks: [
				{
					taskId: "t-eng-42",
					taskKey: "ENG-42",
					title: "API Auth Migration",
					status: "todo",
					priority: "p0",
					overdueDays: 3,
				},
			],
		});

		const compiled = compileRenderUiSpec(parsed);
		expect(validateSpec(compiled).valid).toBe(true);
		expect(compiled.root).toBe("root-card");
		expect(compiled.elements["task-0"]?.on).toEqual({
			press: { action: "inspectTask", params: { taskId: "t-eng-42" } },
		});

		const html = renderToStaticMarkup(
			createElement(ExecutiveSpecSurface, {
				spec: compiled,
				onInspectTask: () => {},
				onInspectMember: () => {},
			}),
		);
		expect(html).toContain("Executive Snapshot");
		expect(html).toContain("Status Distribution");
		expect(html).toContain("Priority Split");
		expect(html).toContain("Overdue P0");
		expect(html).toContain("ENG-42");
		expect(html).toContain("Focus on P0 queue.");
	});

	it("heals legacy flattened inline specs (thread-c4d58071) and hides empty/broken elements", () => {
		const malformedLegacy = {
			root: "main",
			elements: {
				main: {
					type: "Card",
					props: { title: "Yönetici Özeti", subtitle: "Gecikmiş P0 Görevleri ve İş Yükü Durumu" },
					children: ["metrics-grid", "task-table"],
				},
				"metrics-grid": {
					type: "Grid",
					columns: 2,
					gap: "md",
					children: ["metric-p0", "metric-overdue"],
				},
				"metric-p0": {
					type: "Metric",
					label: "Gecikmiş P0 Görevler",
					value: "2",
					detail: "Tümü Deniz Kaya'ya atandı",
					tone: "danger",
				},
				"metric-overdue": {
					type: "Metric",
					label: "Toplam Gecikmiş Görev",
					value: "4",
					detail: "P0 ve P1 öncelikli",
					tone: "warn",
				},
				"task-table": {
					type: "DataTable",
					title: "Gecikmiş P0 Görev Listesi",
					columns: ["Görev Kodu", "Başlık", "Atanan", "Gecikme (Gün)", "Durum"],
					rows: [
						["ENG-42", "API Auth Migration", "Deniz Kaya", "3 gün", "Backlog"],
						["ENG-47", "Billing Webhook Retry", "Deniz Kaya", "2 gün", "Backlog"],
					],
				},
			},
		} as unknown as Spec;

		const healed = normalizeExecutiveSpec(malformedLegacy);
		expect(healed.elements["metric-p0"]?.props).toMatchObject({
			label: "Gecikmiş P0 Görevler",
			value: "2",
		});

		const html = renderToStaticMarkup(
			createElement(ExecutiveSpecSurface, {
				spec: malformedLegacy,
				onInspectTask: () => {},
				onInspectMember: () => {},
			}),
		);
		expect(html).toContain("Gecikmiş P0 Görevler");
		expect(html).toContain("2");
		expect(html).toContain("ENG-42");
		expect(html).toContain("API Auth Migration");

		// Truly empty / broken elements must render nothing (no blank boxes, no crash)
		const broken: Spec = {
			root: "root",
			elements: {
				root: {
					type: "Card",
					props: { title: "Guard Check" },
					children: ["empty-metric", "broken-table"],
				},
				"empty-metric": { type: "Metric", props: {}, children: [] },
				"broken-table": { type: "DataTable", props: {}, children: [] },
			},
		};
		const brokenHtml = renderToStaticMarkup(
			createElement(ExecutiveSpecSurface, {
				spec: broken,
				onInspectTask: () => {},
				onInspectMember: () => {},
			}),
		);
		expect(brokenHtml).toContain("Guard Check");
		expect(brokenHtml).not.toContain("<table");
		expect(brokenHtml).not.toContain("rounded-[8px]");
	});

	it("transforms prose + spec JSONL fence into text and data-spec parts", async () => {
		const patches = [
			'{"op":"add","path":"/root","value":"card-1"}',
			'{"op":"add","path":"/elements/card-1","value":{"type":"Card","props":{"title":"Status Breakdown"},"children":["chart-1"]}}',
			'{"op":"add","path":"/elements/chart-1","value":{"type":"BarChart","props":{"title":"Tasks by Status","data":[{"label":"Todo","value":8,"tone":"accent"},{"label":"In Progress","value":1,"tone":"safe"}]},"children":[]}}',
		].join("\n");

		const out = await collectPipeChunks([
			{ type: "text-start", id: "t1" },
			{ type: "text-delta", id: "t1", delta: "Here is the current breakdown:\n\n" },
			{ type: "text-delta", id: "t1", delta: "```spec\n" },
			{ type: "text-delta", id: "t1", delta: `${patches}\n` },
			{ type: "text-delta", id: "t1", delta: "```\n" },
			{ type: "text-end", id: "t1" },
		]);

		const specChunks = out.filter((c) => c.type === SPEC_DATA_PART_TYPE);
		expect(specChunks.length).toBe(3);

		const textContent = out
			.filter((c) => c.type === "text-delta")
			.map((c) => String(c.delta ?? ""))
			.join("");
		expect(textContent).toContain("Here is the current breakdown:");
		expect(textContent).not.toContain('"op":"add"');

		const spec = buildSpecFromParts(specChunks as unknown as DataPart[]);
		expect(spec?.root).toBe("card-1");
		expect(spec?.elements["chart-1"]?.type).toBe("BarChart");
	});

	it("renders all catalog components including charts, table, callout, and TaskItem", () => {
		const spec: Spec = {
			root: "root-card",
			elements: {
				"root-card": {
					type: "Card",
					props: { title: "Workspace Status", subtitle: "Deterministic D1 snapshot" },
					children: [
						"kpi-grid",
						"status-bars",
						"status-donut",
						"summary-table",
						"risk-callout",
						"task-row",
						"unknown-widget",
					],
				},
				"kpi-grid": {
					type: "Grid",
					props: { columns: 2, gap: "sm" },
					children: ["m1", "m2"],
				},
				m1: {
					type: "Metric",
					props: { label: "Total Tasks", value: "12", detail: "Active: 11", tone: "accent" },
					children: [],
				},
				m2: {
					type: "Metric",
					props: { label: "Overdue P0", value: "2", tone: "danger" },
					children: [],
				},
				"status-bars": {
					type: "BarChart",
					props: {
						title: "By Status",
						orientation: "horizontal",
						data: [
							{ label: "Todo", value: 8, tone: "accent" },
							{ label: "In Progress", value: 1, tone: "safe" },
							{ label: "Done", value: 1, tone: "neutral" },
						],
					},
					children: [],
				},
				"status-donut": {
					type: "DonutChart",
					props: {
						title: "Priority Mix",
						centerLabel: "Total",
						data: [
							{ label: "P0", value: 3, tone: "danger" },
							{ label: "P1", value: 6, tone: "warn" },
							{ label: "P2", value: 3, tone: "neutral" },
						],
					},
					children: [],
				},
				"summary-table": {
					type: "DataTable",
					props: {
						title: "Breakdown Table",
						columns: ["Status", "Count"],
						rows: [
							["Todo", "8"],
							["Done", "1"],
						],
					},
					children: [],
				},
				"risk-callout": {
					type: "Callout",
					props: { title: "Bottleneck", message: "Deniz owns 2 overdue P0 tasks.", tone: "warn" },
					children: [],
				},
				"task-row": {
					type: "TaskItem",
					props: {
						taskId: "t-eng-42",
						taskKey: "ENG-42",
						title: "API Auth Migration",
						status: "todo",
						priority: "p0",
						overdueDays: 3,
					},
					children: [],
				},
				"unknown-widget": {
					type: "NonExistentWidget",
					props: {},
					children: [],
				},
			},
		};

		const html = renderToStaticMarkup(
			createElement(ExecutiveSpecSurface, {
				spec,
				onInspectTask: () => {},
				onInspectMember: () => {},
			}),
		);

		expect(html).toContain("Workspace Status");
		expect(html).toContain("Total Tasks");
		expect(html).toContain("12");
		expect(html).toContain("By Status");
		expect(html).toContain("Priority Mix");
		expect(html).toContain("<svg");
		expect(html).toContain("Breakdown Table");
		expect(html).toContain("Deniz owns 2 overdue P0 tasks.");
		expect(html).toContain("ENG-42");
		expect(html).not.toContain("NaN");
		expect(html).not.toContain("NonExistentWidget");
	});

	it("handles zero-value chart datasets without NaN", () => {
		const spec: Spec = {
			root: "stack",
			elements: {
				stack: {
					type: "Stack",
					props: { direction: "vertical", gap: "sm" },
					children: ["bars", "donut"],
				},
				bars: {
					type: "BarChart",
					props: {
						orientation: "vertical",
						data: [{ label: "Empty", value: 0 }],
					},
					children: [],
				},
				donut: {
					type: "DonutChart",
					props: {
						data: [{ label: "Empty", value: 0 }],
					},
					children: [],
				},
			},
		};

		const html = renderToStaticMarkup(
			createElement(ExecutiveSpecSurface, {
				spec,
				onInspectTask: () => {},
				onInspectMember: () => {},
			}),
		);
		expect(html).toContain("Empty");
		expect(html).not.toContain("NaN");
	});
});
