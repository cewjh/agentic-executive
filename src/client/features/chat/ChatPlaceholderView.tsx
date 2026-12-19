import { ArrowRight, ArrowUpRight, Sparkle, WarningCircle } from "@phosphor-icons/react";
import { formatPercent } from "../../../shared/i18n/format";
import { STARTER_SKILLS } from "../../../shared/skills";
import type { TaskWithDerived, WorkloadResponse } from "../../../shared/types";
import { Badge, Button } from "../../components/ui";
import * as m from "../../paraglide/messages.js";
import { useLocale } from "../../providers/LocaleProvider";
import { useShell } from "../../providers/ShellProvider";

export interface ChatPlaceholderViewProps {
	enabledOperationalCount: number;
	workspaceEnabled: boolean;
	workload: WorkloadResponse | null;
	tasks: readonly TaskWithDerived[];
}

function skillTitle(key: string): string {
	switch (key) {
		case "skill_morning_brief_title":
			return m.skill_morning_brief_title();
		case "skill_overdue_triage_title":
			return m.skill_overdue_triage_title();
		case "skill_rebalance_title":
			return m.skill_rebalance_title();
		case "skill_kb_recall_title":
			return m.skill_kb_recall_title();
		case "skill_web_brief_title":
			return m.skill_web_brief_title();
		default:
			return key;
	}
}

export function ChatPlaceholderView({
	enabledOperationalCount,
	workspaceEnabled,
	workload,
	tasks,
}: ChatPlaceholderViewProps) {
	const { setSurface, openSidePane } = useShell();
	const { locale } = useLocale();
	const isStandalone = enabledOperationalCount === 0;
	const topOverdue = tasks.filter((t) => t.isOverdue).slice(0, 3);
	const overloaded = workload?.members.find((mem) => mem.workloadPct >= 100) ?? null;

	return (
		<div className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-4 pt-14 pb-10 sm:px-6 md:pt-8">
			{/* Header */}
			<header className="flex flex-wrap items-center justify-between gap-3">
				<div>
					<h1
						className="text-[20px] font-medium tracking-[-0.02em]"
						style={{ color: "var(--ink-primary)" }}
					>
						{m.nav_chat()}
					</h1>
					<p className="text-[13.5px]" style={{ color: "var(--ink-secondary)" }}>
						{m.chat_header_subtitle()}
					</p>
				</div>
				{isStandalone ? (
					<button
						type="button"
						onClick={() => setSurface("marketplace")}
						className="cursor-pointer rounded-full border-0 bg-transparent p-0"
					>
						<Badge tone="warn">{m.chat_standalone_pill()}</Badge>
					</button>
				) : (
					<Badge tone="accent">{m.chat_active_plugins({ count: enabledOperationalCount })}</Badge>
				)}
			</header>

			{/* Plan 006 readiness card */}
			<section
				className="flex flex-col gap-3 rounded-[10px] border p-5"
				style={{
					backgroundColor: "var(--bg-surface)",
					borderColor: "var(--border-hairline)",
				}}
			>
				<div className="flex items-center gap-2">
					<Sparkle
						size={18}
						weight="regular"
						aria-hidden="true"
						style={{ color: "var(--accent-primary)" }}
					/>
					<h2
						className="text-[15px] font-medium tracking-[-0.012em]"
						style={{ color: "var(--ink-primary)" }}
					>
						{m.chat_plan006_title()}
					</h2>
				</div>
				<p className="text-[14px] leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
					{m.chat_plan006_body()}
				</p>
				{workspaceEnabled && (
					<div className="flex flex-wrap gap-2">
						<Button variant="primary" size="sm" onClick={() => setSurface("workspace")}>
							{m.chat_open_workspace_pane()}
							<ArrowRight size={14} weight="regular" aria-hidden="true" />
						</Button>
						<Button
							variant="secondary"
							size="sm"
							onClick={() => openSidePane({ kind: "workspace" })}
						>
							{m.pane_title_workspace()}
						</Button>
					</div>
				)}
			</section>

			{/* Live Workspace quick inspect */}
			{workspaceEnabled && (topOverdue.length > 0 || overloaded) && (
				<section className="flex flex-col gap-2.5">
					<h2 className="text-[12px] font-medium" style={{ color: "var(--ink-muted)" }}>
						{m.chat_quick_inspect_title()}
					</h2>
					<div className="flex flex-col gap-2">
						{overloaded && (
							<button
								type="button"
								onClick={() => openSidePane({ kind: "member", userId: overloaded.userId })}
								className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-[10px] border px-4 py-3 text-left transition-[background-color,border-color] duration-150 hover:bg-[var(--bg-surface-hover)]"
								style={{
									backgroundColor: "var(--bg-surface)",
									borderColor: "var(--border-hairline)",
								}}
							>
								<span className="flex min-w-0 items-center gap-2.5">
									<WarningCircle
										size={16}
										weight="regular"
										aria-hidden="true"
										style={{ color: "var(--status-danger)", flexShrink: 0 }}
									/>
									<span className="truncate text-[13.5px] font-medium">{overloaded.user.name}</span>
									<Badge tone="danger" mono>
										{formatPercent(overloaded.workloadPct, locale)}
									</Badge>
								</span>
								<ArrowUpRight
									size={15}
									weight="regular"
									aria-hidden="true"
									style={{ color: "var(--ink-muted)", flexShrink: 0 }}
								/>
							</button>
						)}
						{topOverdue.map((task) => (
							<button
								key={task.id}
								type="button"
								onClick={() => openSidePane({ kind: "task", taskId: task.id })}
								className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-[10px] border px-4 py-2.5 text-left transition-[background-color,border-color] duration-150 hover:bg-[var(--bg-surface-hover)]"
								style={{
									backgroundColor: "var(--bg-surface)",
									borderColor: "var(--border-hairline)",
								}}
							>
								<span className="flex min-w-0 items-center gap-2.5">
									<span className="font-mono text-[12px]" style={{ color: "var(--status-danger)" }}>
										{task.key}
									</span>
									<span className="min-w-0 truncate text-[13.5px]">{task.title}</span>
									<Badge tone="danger" mono>
										{m.task_overdue_days({ days: task.daysOverdue })}
									</Badge>
								</span>
								<ArrowUpRight
									size={15}
									weight="regular"
									aria-hidden="true"
									style={{ color: "var(--ink-muted)", flexShrink: 0 }}
								/>
							</button>
						))}
					</div>
				</section>
			)}

			{/* Starter skills preview */}
			<section className="flex flex-col gap-2.5">
				<h2 className="text-[12px] font-medium" style={{ color: "var(--ink-muted)" }}>
					{m.chat_starters_title()}
				</h2>
				<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
					{STARTER_SKILLS.map((skill) => (
						<div
							key={skill.id}
							className="flex items-center justify-between gap-2 rounded-[10px] border px-3.5 py-2.5"
							style={{
								backgroundColor: "var(--bg-surface)",
								borderColor: "var(--border-hairline)",
							}}
						>
							<span
								className="min-w-0 truncate text-[13px]"
								style={{ color: "var(--ink-primary)" }}
							>
								{skillTitle(skill.titleKey)}
							</span>
							<Badge tone={skill.mode === "instant_briefing" ? "accent" : "neutral"}>
								{skill.mode === "instant_briefing"
									? m.chat_skill_instant()
									: m.chat_skill_template()}
							</Badge>
						</div>
					))}
				</div>
			</section>

			{/* Disabled composer placeholder */}
			<div
				className="rounded-[12px] border px-4 py-3 text-[13.5px]"
				style={{
					backgroundColor: "var(--bg-surface)",
					borderColor: "var(--border-strong)",
					color: "var(--ink-muted)",
				}}
			>
				{m.chat_composer_placeholder()}
			</div>
		</div>
	);
}
