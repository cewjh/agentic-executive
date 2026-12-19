import { PencilSimple, UserMinus } from "@phosphor-icons/react";
import { formatPercent } from "../../../shared/i18n/format";
import type { MemberWorkload, User, WorkloadBand } from "../../../shared/types";
import { Badge, Button } from "../../components/ui";
import * as m from "../../paraglide/messages.js";
import { useLocale } from "../../providers/LocaleProvider";

export interface TeamWorkloadViewProps {
	members: readonly (MemberWorkload & { user: User })[];
	onInspect: (userId: string) => void;
	onEdit: (user: User) => void;
	onRemove: (user: User) => void;
}

function bandColor(band: WorkloadBand): string {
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

function bandTone(band: WorkloadBand) {
	if (band === "critical") return "danger" as const;
	if (band === "overloaded") return "warn" as const;
	if (band === "available") return "safe" as const;
	return "neutral" as const;
}

function bandLabel(band: WorkloadBand): string {
	switch (band) {
		case "critical":
			return m.team_band_critical();
		case "overloaded":
			return m.team_band_overloaded();
		case "near_capacity":
			return m.team_band_near_capacity();
		case "available":
			return m.team_band_available();
	}
}

export function TeamWorkloadView({ members, onInspect, onEdit, onRemove }: TeamWorkloadViewProps) {
	const { locale } = useLocale();

	return (
		<div className="grid grid-cols-1 gap-4 md:grid-cols-2">
			{members.map((item) => {
				const barWidth = Math.min(100, Math.max(0, item.workloadPct));
				const color = bandColor(item.band);
				return (
					<article
						key={item.userId}
						className="flex flex-col gap-3.5 rounded-[10px] border p-4"
						style={{
							backgroundColor: "var(--bg-surface)",
							borderColor: "var(--border-hairline)",
						}}
					>
						<div className="flex items-start justify-between gap-3">
							<button
								type="button"
								onClick={() => onInspect(item.userId)}
								className="flex min-w-0 cursor-pointer items-center gap-3 rounded-[6px] border-0 bg-transparent p-0 text-left"
							>
								<span
									className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border font-mono text-[13px] font-medium"
									style={{
										backgroundColor: "var(--bg-canvas)",
										borderColor: "var(--border-hairline)",
										color: "var(--ink-primary)",
									}}
								>
									{item.user.avatarInitials}
								</span>
								<span className="min-w-0">
									<span
										className="block truncate text-[14.5px] font-medium hover:underline"
										style={{ color: "var(--ink-primary)" }}
									>
										{item.user.name}
									</span>
									<span
										className="block truncate text-[12.5px]"
										style={{ color: "var(--ink-secondary)" }}
									>
										{item.user.role} · {item.user.department}
									</span>
								</span>
							</button>
							<Badge tone={bandTone(item.band)} mono>
								{formatPercent(item.workloadPct, locale)}
							</Badge>
						</div>

						{/* Capacity bar */}
						<div className="flex flex-col gap-1.5">
							<div className="flex items-center justify-between gap-2 text-[12px]">
								<span style={{ color: "var(--ink-secondary)" }}>{bandLabel(item.band)}</span>
								<span className="font-mono tabular-nums" style={{ color: "var(--ink-muted)" }}>
									{m.team_active_hours({
										active: item.activeHours,
										capacity: item.weeklyCapacityHours,
									})}
								</span>
							</div>
							<div
								className="h-2 w-full overflow-hidden rounded-full"
								style={{ backgroundColor: "var(--bg-surface-active)" }}
							>
								<div
									className="h-full rounded-full transition-[width] duration-200 ease-out"
									style={{ width: `${barWidth}%`, backgroundColor: color }}
								/>
							</div>
						</div>

						{/* Metrics + actions */}
						<div
							className="flex flex-wrap items-center justify-between gap-2 border-t pt-3"
							style={{ borderColor: "var(--border-hairline)" }}
						>
							<div className="flex flex-wrap items-center gap-1.5">
								<Badge tone={item.overdueCount > 0 ? "warn" : "neutral"} mono>
									{m.team_overdue_count({ count: item.overdueCount })}
								</Badge>
								{item.overdueP0Count > 0 && (
									<Badge tone="danger" mono>
										{m.team_overdue_p0_count({ count: item.overdueP0Count })}
									</Badge>
								)}
							</div>
							<div className="flex items-center gap-1.5">
								<Button
									size="sm"
									variant="ghost"
									onClick={() => onEdit(item.user)}
									aria-label={`${m.common_edit()}: ${item.user.name}`}
								>
									<PencilSimple size={14} weight="regular" aria-hidden="true" />
									{m.common_edit()}
								</Button>
								<Button
									size="sm"
									variant="danger"
									onClick={() => onRemove(item.user)}
									aria-label={`${m.common_remove()}: ${item.user.name}`}
								>
									<UserMinus size={14} weight="regular" aria-hidden="true" />
									{m.common_remove()}
								</Button>
							</div>
						</div>
					</article>
				);
			})}
		</div>
	);
}
