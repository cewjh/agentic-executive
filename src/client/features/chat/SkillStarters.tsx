import type { PluginId } from "../../../shared/constants";
import { STARTER_SKILLS } from "../../../shared/skills";
import type { StarterSkill } from "../../../shared/types";
import { Badge } from "../../components/ui";
import * as m from "../../paraglide/messages.js";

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

export function resolveSkillPrompt(key: string): string {
	switch (key) {
		case "skill_morning_brief_prompt":
			return m.skill_morning_brief_prompt();
		case "skill_overdue_triage_prompt":
			return m.skill_overdue_triage_prompt();
		case "skill_rebalance_prompt":
			return m.skill_rebalance_prompt();
		case "skill_kb_recall_prompt":
			return m.skill_kb_recall_prompt();
		case "skill_web_brief_prompt":
			return m.skill_web_brief_prompt();
		default:
			return key;
	}
}

export interface SkillStartersProps {
	enabledPlugins: ReadonlySet<PluginId>;
	onSelectSkill: (skill: StarterSkill, promptText: string) => void;
}

export function SkillStarters({ enabledPlugins, onSelectSkill }: SkillStartersProps) {
	const available = STARTER_SKILLS.filter((skill) =>
		skill.requiredPlugins.every((id) => enabledPlugins.has(id)),
	);
	if (available.length === 0) return null;

	return (
		<div className="flex flex-col gap-2">
			<span className="text-[12px] font-medium" style={{ color: "var(--ink-muted)" }}>
				{m.chat_starters_title()}
			</span>
			<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
				{available.map((skill) => (
					<button
						key={skill.id}
						type="button"
						onClick={() => onSelectSkill(skill, resolveSkillPrompt(skill.promptKey))}
						className="flex cursor-pointer items-center justify-between gap-2 rounded-[10px] border px-3.5 py-2.5 text-left transition-[background-color,border-color] duration-150 hover:bg-[var(--bg-surface-hover)]"
						style={{
							backgroundColor: "var(--bg-surface)",
							borderColor: "var(--border-hairline)",
						}}
					>
						<span className="min-w-0 truncate text-[13px]" style={{ color: "var(--ink-primary)" }}>
							{skillTitle(skill.titleKey)}
						</span>
						<Badge tone={skill.mode === "instant_briefing" ? "accent" : "neutral"}>
							{skill.mode === "instant_briefing" ? m.chat_skill_instant() : m.chat_skill_template()}
						</Badge>
					</button>
				))}
			</div>
		</div>
	);
}
