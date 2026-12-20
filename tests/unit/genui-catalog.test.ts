import { pipeJsonRender, SPEC_DATA_PART_TYPE, type Spec } from "@json-render/core";
import { buildSpecFromParts, type DataPart } from "@json-render/react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ExecutiveSpecSurface } from "../../src/client/features/chat/genui/ExecutiveUiRegistry";
import { buildGenUiSystemInstructions } from "../../src/shared/genui-catalog";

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
	it("generates inline catalog instructions with all components and ASCII ban", () => {
		const instructions = buildGenUiSystemInstructions();
		for (const component of [
			"Card",
			"Grid",
			"Metric",
			"BarChart",
			"DonutChart",
			"DataTable",
			"Callout",
			"TaskItem",
		]) {
			expect(instructions).toContain(component);
		}
		expect(instructions).toContain("NEVER draw ASCII or Unicode text charts");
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
