import type { Spec } from "@json-render/core";
import { defineRegistry, JSONUIProvider, Renderer } from "@json-render/react";
import { ArrowUpRight, CheckCircle, Info, Warning, WarningCircle } from "@phosphor-icons/react";
import { Component, createContext, type ReactNode, useContext, useMemo } from "react";
import { executiveUiCatalog, normalizeExecutiveSpec } from "../../../../shared/genui-catalog";
import { getBcp47 } from "../../../../shared/i18n/format";
import { Badge, Button } from "../../../components/ui";
import * as m from "../../../paraglide/messages.js";
import { getLocale } from "../../../paraglide/runtime.js";

type ToneKey = "accent" | "safe" | "warn" | "danger" | "neutral";
type CalloutToneKey = "info" | "safe" | "warn" | "danger";

interface ExecutiveUiCallbacks {
	onInspectTask: (taskId: string) => void;
	onInspectMember: (userId: string) => void;
}

const ExecutiveUiCallbacksContext = createContext<ExecutiveUiCallbacks>({
	onInspectTask: () => {},
	onInspectMember: () => {},
});

const SERIES_COLORS = [
	"var(--accent-primary)",
	"var(--status-safe)",
	"var(--status-warn)",
	"var(--status-danger)",
	"var(--status-neutral-bar)",
	"oklch(0.58 0.11 235)",
] as const;

function toneColor(tone: ToneKey | undefined, fallbackIndex = 0): string {
	switch (tone) {
		case "accent":
			return "var(--accent-primary)";
		case "safe":
			return "var(--status-safe)";
		case "warn":
			return "var(--status-warn)";
		case "danger":
			return "var(--status-danger)";
		case "neutral":
			return "var(--status-neutral-bar)";
		default:
			return SERIES_COLORS[fallbackIndex % SERIES_COLORS.length] ?? "var(--accent-primary)";
	}
}

function metricValueColor(tone: ToneKey | undefined): string {
	switch (tone) {
		case "accent":
			return "var(--accent-primary)";
		case "safe":
			return "var(--status-safe)";
		case "warn":
			return "var(--status-warn)";
		case "danger":
			return "var(--status-danger)";
		default:
			return "var(--ink-primary)";
	}
}

function formatNumber(value: number): string {
	const locale = getLocale();
	return new Intl.NumberFormat(getBcp47(locale), {
		maximumFractionDigits: Number.isInteger(value) ? 0 : 1,
	}).format(value);
}

function formatShare(value: number, total: number): string {
	if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return "";
	const locale = getLocale();
	return new Intl.NumberFormat(getBcp47(locale), {
		style: "percent",
		maximumFractionDigits: 1,
	}).format(Math.max(0, value) / total);
}

function formatValueWithUnit(value: number, unit?: string): string {
	const formatted = formatNumber(value);
	if (!unit) return formatted;
	if (unit === "%") return `${formatted}%`;
	return `${formatted} ${unit}`;
}

function withUniqueKeys<T>(
	items: readonly T[],
	baseKey: (item: T) => string,
): Array<{ key: string; item: T }> {
	const seen = new Map<string, number>();
	return items.map((item) => {
		const raw = baseKey(item);
		const count = (seen.get(raw) ?? 0) + 1;
		seen.set(raw, count);
		return {
			key: count === 1 ? raw : `${raw}#${count}`,
			item,
		};
	});
}

function gridColumnsClass(columns?: 1 | 2 | 3 | 4): string {
	switch (columns) {
		case 1:
			return "grid-cols-1";
		case 3:
			return "grid-cols-1 sm:grid-cols-3";
		case 4:
			return "grid-cols-2 sm:grid-cols-4";
		default:
			return "grid-cols-1 sm:grid-cols-2";
	}
}

function calloutStyles(tone: CalloutToneKey | undefined): {
	bg: string;
	border: string;
	color: string;
	icon: typeof Info;
} {
	switch (tone) {
		case "safe":
			return {
				bg: "var(--status-safe-soft)",
				border: "var(--status-safe)",
				color: "var(--status-safe)",
				icon: CheckCircle,
			};
		case "warn":
			return {
				bg: "var(--status-warn-soft)",
				border: "var(--status-warn)",
				color: "var(--status-warn)",
				icon: Warning,
			};
		case "danger":
			return {
				bg: "var(--status-danger-soft)",
				border: "var(--status-danger)",
				color: "var(--status-danger)",
				icon: WarningCircle,
			};
		default:
			return {
				bg: "var(--accent-primary-soft)",
				border: "var(--accent-primary)",
				color: "var(--accent-primary)",
				icon: Info,
			};
	}
}

function TaskItemRow({
	taskId,
	taskKey,
	title,
	status,
	priority,
	note,
	overdueDays,
	onPress,
}: {
	taskId: string;
	taskKey: string;
	title: string;
	status: string;
	priority?: "p0" | "p1" | "p2" | "p3";
	note?: string;
	overdueDays?: number;
	onPress: () => void;
}) {
	const priorityTone =
		priority === "p0" ? "danger" : priority === "p1" ? "warn" : ("neutral" as const);
	const isOverdue = typeof overdueDays === "number" && overdueDays > 0;

	return (
		<article
			className="flex items-center justify-between gap-3 rounded-[10px] border px-3.5 py-2.5"
			style={{
				backgroundColor: "var(--bg-canvas)",
				borderColor: "var(--border-hairline)",
			}}
		>
			<div className="flex min-w-0 flex-1 flex-col gap-0.5">
				<div className="flex min-w-0 flex-wrap items-center gap-2">
					<span
						className="font-mono text-[12px] tabular-nums"
						style={{ color: isOverdue ? "var(--status-danger)" : "var(--ink-secondary)" }}
					>
						{taskKey}
					</span>
					<span
						className="min-w-0 truncate text-[13.5px] font-medium"
						style={{ color: "var(--ink-primary)" }}
					>
						{title}
					</span>
					{priority && <Badge tone={priorityTone}>{priority.toLocaleUpperCase("en-US")}</Badge>}
					<Badge tone="neutral">{status}</Badge>
					{isOverdue && (
						<Badge tone="danger" mono>
							{m.task_overdue_days({ days: overdueDays })}
						</Badge>
					)}
				</div>
				{note && (
					<p className="truncate text-[12px]" style={{ color: "var(--ink-muted)" }}>
						{note}
					</p>
				)}
			</div>
			<Button size="sm" variant="ghost" onClick={onPress} data-task-id={taskId}>
				{m.chat_card_inspect()}
				<ArrowUpRight size={13} weight="regular" aria-hidden="true" />
			</Button>
		</article>
	);
}

const { registry: executiveUiRegistry } = defineRegistry(executiveUiCatalog, {
	components: {
		Card: ({ props, children }) => {
			const title = typeof props?.title === "string" ? props.title : "";
			const subtitle = typeof props?.subtitle === "string" ? props.subtitle : undefined;
			return (
				<section
					className="flex flex-col gap-3 rounded-[10px] border p-4"
					style={{
						backgroundColor: "var(--bg-surface)",
						borderColor: "var(--border-hairline)",
					}}
				>
					{(title || subtitle) && (
						<div className="flex flex-col gap-0.5">
							{title && (
								<h3
									className="text-[14px] font-medium tracking-[-0.01em]"
									style={{ color: "var(--ink-primary)" }}
								>
									{title}
								</h3>
							)}
							{subtitle && (
								<p className="text-[12.5px]" style={{ color: "var(--ink-secondary)" }}>
									{subtitle}
								</p>
							)}
						</div>
					)}
					<div className="flex flex-col gap-3">{children}</div>
				</section>
			);
		},

		Grid: ({ props, children }) => (
			<div
				className={`grid ${gridColumnsClass(props?.columns)} ${props?.gap === "sm" ? "gap-2" : "gap-3"}`}
			>
				{children}
			</div>
		),

		Stack: ({ props, children }) => (
			<div
				className={`flex ${props?.direction === "horizontal" ? "flex-row flex-wrap items-stretch" : "flex-col"} ${props?.gap === "sm" ? "gap-2" : "gap-3"}`}
			>
				{children}
			</div>
		),

		Metric: ({ props }) => {
			const label = typeof props?.label === "string" ? props.label : "";
			const value =
				typeof props?.value === "string" || typeof props?.value === "number"
					? String(props.value)
					: "";
			if (!label && !value) return null;
			return (
				<div
					className="flex flex-col gap-1 rounded-[8px] border px-3 py-2.5"
					style={{
						backgroundColor: "var(--bg-canvas)",
						borderColor: "var(--border-hairline)",
					}}
				>
					{label && (
						<span className="text-[12px] font-medium" style={{ color: "var(--ink-secondary)" }}>
							{label}
						</span>
					)}
					{value && (
						<span
							className="font-mono text-[20px] font-medium leading-tight tabular-nums tracking-[-0.02em]"
							style={{ color: metricValueColor(props?.tone) }}
						>
							{value}
						</span>
					)}
					{typeof props?.detail === "string" && props.detail && (
						<span className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
							{props.detail}
						</span>
					)}
				</div>
			);
		},

		BarChart: ({ props }) => {
			const safeData = (Array.isArray(props?.data) ? props.data : []).filter(
				(d) => d && typeof d.label === "string" && Number.isFinite(d.value),
			);
			if (safeData.length === 0) return null;
			const keyedData = withUniqueKeys(safeData, (item) => `${item.label}:${item.value}`);
			const maxValue = safeData.reduce((max, item) => Math.max(max, Math.max(0, item.value)), 0);
			const totalValue = safeData.reduce((sum, item) => sum + Math.max(0, item.value), 0);
			const isVertical = props.orientation === "vertical";
			const chartLabel = props.title ?? "Bar chart";

			return (
				<figure className="flex flex-col gap-2.5" aria-label={chartLabel}>
					{(props.title || props.subtitle) && (
						<figcaption className="flex flex-col gap-0.5">
							{props.title && (
								<span className="text-[13px] font-medium" style={{ color: "var(--ink-primary)" }}>
									{props.title}
								</span>
							)}
							{props.subtitle && (
								<span className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
									{props.subtitle}
								</span>
							)}
						</figcaption>
					)}

					{keyedData.length === 0 ? (
						<p className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
							—
						</p>
					) : isVertical ? (
						<div className="flex items-end gap-2.5 pt-2" style={{ minHeight: "152px" }}>
							{keyedData.map(({ key, item }, idx) => {
								const clamped = Math.max(0, item.value);
								const heightPct =
									maxValue > 0 ? Math.max(clamped > 0 ? 4 : 0, (clamped / maxValue) * 100) : 0;
								const color = toneColor(item.tone, idx);
								return (
									<div key={key} className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
										<span
											className="font-mono text-[12px] tabular-nums"
											style={{ color: "var(--ink-secondary)" }}
										>
											{formatValueWithUnit(item.value, props.unit)}
										</span>
										<div
											className="flex h-[108px] w-full items-end overflow-hidden rounded-[6px]"
											style={{ backgroundColor: "var(--bg-surface-active)" }}
										>
											<div
												className="w-full rounded-t-[6px] transition-[height] duration-200"
												style={{
													height: `${heightPct}%`,
													backgroundColor: color,
												}}
											/>
										</div>
										<span
											className="w-full truncate text-center text-[12px]"
											style={{ color: "var(--ink-primary)" }}
											title={item.label}
										>
											{item.label}
										</span>
									</div>
								);
							})}
						</div>
					) : (
						<div className="flex flex-col gap-2.5">
							{keyedData.map(({ key, item }, idx) => {
								const clamped = Math.max(0, item.value);
								const widthPct = maxValue > 0 ? (clamped / maxValue) * 100 : 0;
								const share = props.unit === "%" ? "" : formatShare(clamped, totalValue);
								const color = toneColor(item.tone, idx);
								return (
									<div key={key} className="flex flex-col gap-1">
										<div className="flex items-baseline justify-between gap-2">
											<span
												className="min-w-0 truncate text-[12.5px] font-medium"
												style={{ color: "var(--ink-primary)" }}
											>
												{item.label}
											</span>
											<div className="flex shrink-0 items-baseline gap-1.5 font-mono text-[12px] tabular-nums">
												<span style={{ color: "var(--ink-primary)" }}>
													{formatValueWithUnit(item.value, props.unit)}
												</span>
												{share && <span style={{ color: "var(--ink-muted)" }}>({share})</span>}
											</div>
										</div>
										<div
											className="h-2.5 w-full overflow-hidden rounded-full"
											style={{ backgroundColor: "var(--bg-surface-active)" }}
										>
											<div
												className="h-full rounded-full transition-[width] duration-200"
												style={{
													width: `${Math.min(100, Math.max(0, widthPct))}%`,
													backgroundColor: color,
												}}
											/>
										</div>
										{item.note && (
											<span className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
												{item.note}
											</span>
										)}
									</div>
								);
							})}
						</div>
					)}
				</figure>
			);
		},

		DonutChart: ({ props }) => {
			const safeData = (Array.isArray(props?.data) ? props.data : []).filter(
				(d) => d && typeof d.label === "string" && Number.isFinite(d.value) && d.value >= 0,
			);
			if (safeData.length === 0) return null;
			const keyedData = withUniqueKeys(safeData, (item) => `${item.label}:${item.value}`);
			const total = safeData.reduce((sum, item) => sum + item.value, 0);
			const size = 152;
			const strokeWidth = 22;
			const radius = (size - strokeWidth) / 2;
			const circumference = 2 * Math.PI * radius;
			const centerVal = props.centerValue ?? formatValueWithUnit(total, props.unit);

			let cumulative = 0;
			const segments =
				total > 0
					? keyedData.map(({ key, item }, idx) => {
							const fraction = item.value / total;
							const dashLength = fraction * circumference;
							const dashOffset = -cumulative * circumference;
							cumulative += fraction;
							return {
								key,
								...item,
								color: toneColor(item.tone, idx),
								dashLength,
								dashOffset,
								share: formatShare(item.value, total),
							};
						})
					: [];

			return (
				<figure className="flex flex-col gap-2.5" aria-label={props.title ?? "Donut chart"}>
					{(props.title || props.subtitle) && (
						<figcaption className="flex flex-col gap-0.5">
							{props.title && (
								<span className="text-[13px] font-medium" style={{ color: "var(--ink-primary)" }}>
									{props.title}
								</span>
							)}
							{props.subtitle && (
								<span className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
									{props.subtitle}
								</span>
							)}
						</figcaption>
					)}

					<div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
						<div className="relative h-[152px] w-[152px] shrink-0">
							<svg
								viewBox={`0 0 ${size} ${size}`}
								className="h-full w-full -rotate-90"
								aria-hidden="true"
							>
								<circle
									cx={size / 2}
									cy={size / 2}
									r={radius}
									fill="none"
									stroke="var(--bg-surface-active)"
									strokeWidth={strokeWidth}
								/>
								{segments.map((seg) =>
									seg.value > 0 ? (
										<circle
											key={seg.key}
											cx={size / 2}
											cy={size / 2}
											r={radius}
											fill="none"
											stroke={seg.color}
											strokeWidth={strokeWidth}
											strokeDasharray={`${seg.dashLength} ${circumference}`}
											strokeDashoffset={seg.dashOffset}
										/>
									) : null,
								)}
							</svg>
							<div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
								<span
									className="font-mono text-[18px] font-medium leading-none tabular-nums"
									style={{ color: "var(--ink-primary)" }}
								>
									{centerVal}
								</span>
								{props.centerLabel && (
									<span className="mt-1 text-[12px]" style={{ color: "var(--ink-muted)" }}>
										{props.centerLabel}
									</span>
								)}
							</div>
						</div>

						<ul className="flex min-w-0 flex-1 flex-col gap-1.5 w-full">
							{keyedData.map(({ key, item }, idx) => (
								<li key={key} className="flex items-center justify-between gap-2 text-[12.5px]">
									<span className="flex min-w-0 items-center gap-2">
										<span
											className="h-2.5 w-2.5 shrink-0 rounded-full"
											style={{ backgroundColor: toneColor(item.tone, idx) }}
											aria-hidden="true"
										/>
										<span className="truncate" style={{ color: "var(--ink-primary)" }}>
											{item.label}
										</span>
									</span>
									<span
										className="flex shrink-0 items-baseline gap-1.5 font-mono text-[12px] tabular-nums"
										style={{ color: "var(--ink-secondary)" }}
									>
										<span>{formatValueWithUnit(item.value, props.unit)}</span>
										{total > 0 && (
											<span style={{ color: "var(--ink-muted)" }}>
												({formatShare(item.value, total)})
											</span>
										)}
									</span>
								</li>
							))}
						</ul>
					</div>
				</figure>
			);
		},

		DataTable: ({ props }) => {
			const columns = Array.isArray(props?.columns) ? props.columns : [];
			const rows = Array.isArray(props?.rows) ? props.rows : [];
			if (columns.length === 0) return null;
			const keyedColumns = withUniqueKeys(columns, (col) => String(col));
			const keyedRows = withUniqueKeys(rows, (row) => (Array.isArray(row) ? row.join("|") : ""));

			return (
				<div className="flex flex-col gap-1.5">
					{props.title && (
						<h4 className="text-[13px] font-medium" style={{ color: "var(--ink-primary)" }}>
							{props.title}
						</h4>
					)}
					<div
						className="overflow-x-auto rounded-[8px] border"
						style={{ borderColor: "var(--border-hairline)" }}
					>
						<table className="w-full border-collapse text-left text-[12.5px]">
							<thead>
								<tr
									className="border-b"
									style={{
										backgroundColor: "var(--bg-canvas)",
										borderColor: "var(--border-hairline)",
									}}
								>
									{keyedColumns.map(({ key, item: col }) => (
										<th
											key={key}
											className="whitespace-nowrap px-3 py-2 text-[12px] font-medium"
											style={{ color: "var(--ink-secondary)" }}
										>
											{col}
										</th>
									))}
								</tr>
							</thead>
							<tbody>
								{keyedRows.map(({ key: rowKey, item: row }, rowIdx) => (
									<tr
										key={rowKey}
										className={rowIdx < keyedRows.length - 1 ? "border-b" : undefined}
										style={{ borderColor: "var(--border-hairline)" }}
									>
										{keyedColumns.map(({ key: colKey }, colIdx) => (
											<td
												key={`${rowKey}:${colKey}`}
												className="px-3 py-2 font-mono text-[12px] tabular-nums"
												style={{ color: "var(--ink-primary)" }}
											>
												{Array.isArray(row) ? (row[colIdx] ?? "") : ""}
											</td>
										))}
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</div>
			);
		},

		Callout: ({ props }) => {
			if (typeof props?.message !== "string" || !props.message.trim()) return null;
			const style = calloutStyles(props.tone);
			const Icon = style.icon;
			return (
				<aside
					className="flex items-start gap-2.5 rounded-[8px] border px-3 py-2.5"
					style={{
						backgroundColor: style.bg,
						borderColor: style.border,
						color: "var(--ink-primary)",
					}}
				>
					<Icon
						size={16}
						weight="regular"
						aria-hidden="true"
						className="mt-0.5 shrink-0"
						style={{ color: style.color }}
					/>
					<div className="flex min-w-0 flex-1 flex-col gap-0.5">
						{props.title && (
							<span className="text-[12.5px] font-medium" style={{ color: "var(--ink-primary)" }}>
								{props.title}
							</span>
						)}
						<p className="text-[12.5px] leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
							{props.message}
						</p>
					</div>
				</aside>
			);
		},

		TaskItem: ({ props, emit, on }) => {
			const { onInspectTask } = useContext(ExecutiveUiCallbacksContext);
			const press = on("press");
			if (typeof props?.taskKey !== "string" && typeof props?.title !== "string") return null;
			return (
				<TaskItemRow
					taskId={typeof props.taskId === "string" ? props.taskId : ""}
					taskKey={typeof props.taskKey === "string" ? props.taskKey : ""}
					title={typeof props.title === "string" ? props.title : ""}
					status={typeof props.status === "string" ? props.status : ""}
					priority={props.priority}
					note={props.note}
					overdueDays={props.overdueDays}
					onPress={() => {
						if (press.bound) {
							emit("press");
						} else if (typeof props.taskId === "string" && props.taskId) {
							onInspectTask(props.taskId);
						}
					}}
				/>
			);
		},
	},
	actions: {
		inspectTask: async () => {},
		inspectMember: async () => {},
	},
});

function UnknownComponentFallback() {
	return null;
}

interface SpecErrorBoundaryProps {
	children: ReactNode;
}

interface SpecErrorBoundaryState {
	hasError: boolean;
}

class SpecErrorBoundary extends Component<SpecErrorBoundaryProps, SpecErrorBoundaryState> {
	override state: SpecErrorBoundaryState = { hasError: false };

	static getDerivedStateFromError(): SpecErrorBoundaryState {
		return { hasError: true };
	}

	override render(): ReactNode {
		if (this.state.hasError) {
			return null;
		}
		return this.props.children;
	}
}

export interface ExecutiveSpecSurfaceProps {
	spec: Spec;
	loading?: boolean;
	onInspectTask: (taskId: string) => void;
	onInspectMember: (userId: string) => void;
}

export function ExecutiveSpecSurface({
	spec,
	loading = false,
	onInspectTask,
	onInspectMember,
}: ExecutiveSpecSurfaceProps) {
	const normalizedSpec = useMemo(() => normalizeExecutiveSpec(spec), [spec]);

	const callbacks = useMemo(
		() => ({ onInspectTask, onInspectMember }),
		[onInspectTask, onInspectMember],
	);

	const handlers = useMemo(
		() => ({
			inspectTask: async (params: Record<string, unknown>) => {
				if (typeof params.taskId === "string" && params.taskId) {
					onInspectTask(params.taskId);
				}
			},
			inspectMember: async (params: Record<string, unknown>) => {
				if (typeof params.userId === "string" && params.userId) {
					onInspectMember(params.userId);
				}
			},
		}),
		[onInspectTask, onInspectMember],
	);

	return (
		<SpecErrorBoundary>
			<ExecutiveUiCallbacksContext.Provider value={callbacks}>
				<JSONUIProvider registry={executiveUiRegistry} handlers={handlers}>
					<Renderer
						spec={normalizedSpec}
						registry={executiveUiRegistry}
						loading={loading}
						fallback={UnknownComponentFallback}
					/>
				</JSONUIProvider>
			</ExecutiveUiCallbacksContext.Provider>
		</SpecErrorBoundary>
	);
}
