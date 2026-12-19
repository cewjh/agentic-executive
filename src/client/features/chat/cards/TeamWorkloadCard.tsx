import { ArrowUpRight } from "@phosphor-icons/react";
import { formatPercent } from "../../../../shared/i18n/format";
import type { MemberWorkload, User, WorkloadBand } from "../../../../shared/types";
import { Badge, Button } from "../../../components/ui";
import * as m from "../../../paraglide/messages.js";
import { useLocale } from "../../../providers/LocaleProvider";

export interface TeamWorkloadCardProps {
	members: readonly (MemberWorkload & { user: User })[];
	onInspectMember: (userId: string) => void;
}

function bandBarColor(band: WorkloadBand): string {
	switch (band) {
		case "critical":
			return "var(--status-danger)";
		case "overloaded":
			return "var(--status-warn)";
		case "near_capacity":
			return "var(--status-neutral-bar)";
		case "available":
			return "var(--status-safe)";
	}
}

function bandBadgeTone(band: WorkloadBand) {
	if (band === "critical") return "danger" as const;
	if (band === "overloaded") return "warn" as const;
	if (band === "available") return "safe" as const;
	return "neutral" as const;
}

export function TeamWorkloadCard({ members, onInspectMember }: TeamWorkloadCardProps) {
	const { locale } = useLocale();
	if (members.length === 0) return null;

	return (
		<section
			className="flex flex-col gap-2 rounded-[10px] border p-3.5"
			style={{
				backgroundColor: "var(--bg-surface)",
				borderColor: "var(--border-hairline)",
			}}
		>
			<div className="flex items-center justify-between gap-2">
				<h4 className="text-[12.5px] font-medium" style={{ color: "var(--ink-secondary)" }}>
					{m.chat_card_workload_title()}
				</h4>
			</div>
			<div className="flex flex-col gap-2">
				{members.map((member) => {
					const barColor = bandBarColor(member.band);
					const tone = bandBadgeTone(member.band);
					return (
						<div key={member.userId} className="flex flex-col gap-1">
							<div className="flex items-center justify-between gap-2">
								<div className="flex min-w-0 items-center gap-2">
									<span
										className="truncate text-[13px] font-medium"
										style={{ color: "var(--ink-primary)" }}
									>
										{member.user.name}
									</span>
									<Badge tone={tone} mono>
										{formatPercent(member.workloadPct, locale)}
									</Badge>
									{member.overdueP0Count > 0 ? (
										<Badge tone="danger" mono>
											{m.chat_card_workload_p0({ count: member.overdueP0Count })}
										</Badge>
									) : member.overdueCount > 0 ? (
										<Badge tone="warn" mono>
											{m.chat_card_workload_overdue({ count: member.overdueCount })}
										</Badge>
									) : null}
								</div>
								<Button size="sm" variant="ghost" onClick={() => onInspectMember(member.userId)}>
									{m.chat_card_inspect()}
									<ArrowUpRight size={13} weight="regular" aria-hidden="true" />
								</Button>
							</div>
							<div
								className="h-1.5 w-full overflow-hidden rounded-full"
								style={{ backgroundColor: "var(--bg-surface-active)" }}
							>
								<div
									className="h-full rounded-full transition-[width] duration-200"
									style={{
										width: `${Math.min(100, Math.max(0, member.workloadPct))}%`,
										backgroundColor: barColor,
									}}
								/>
							</div>
						</div>
					);
				})}
			</div>
		</section>
	);
}
