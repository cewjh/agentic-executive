import type { StarterSkill } from "./types";

export const STARTER_SKILLS: readonly StarterSkill[] = [
	{
		id: "morning-brief",
		titleKey: "skill_morning_brief_title",
		promptKey: "skill_morning_brief_prompt",
		mode: "instant_briefing",
		requiredPlugins: ["workspace-hub"],
	},
	{
		id: "overdue-triage",
		titleKey: "skill_overdue_triage_title",
		promptKey: "skill_overdue_triage_prompt",
		mode: "instant_briefing",
		requiredPlugins: ["workspace-hub"],
	},
	{
		id: "rebalance-workload",
		titleKey: "skill_rebalance_title",
		promptKey: "skill_rebalance_prompt",
		mode: "composer_template",
		requiredPlugins: ["workspace-hub"],
	},
	{
		id: "kb-recall",
		titleKey: "skill_kb_recall_title",
		promptKey: "skill_kb_recall_prompt",
		mode: "composer_template",
		requiredPlugins: ["knowledge-hub"],
	},
	{
		id: "web-competitor-check",
		titleKey: "skill_web_brief_title",
		promptKey: "skill_web_brief_prompt",
		mode: "composer_template",
		requiredPlugins: ["web-research", "knowledge-hub"],
	},
] as const;
