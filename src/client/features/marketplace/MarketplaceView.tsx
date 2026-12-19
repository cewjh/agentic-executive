import { BookOpen, GlobeHemisphereWest, Kanban, Key } from "@phosphor-icons/react";
import { useState } from "react";
import type { PluginId } from "../../../shared/constants";
import type { PluginSummary } from "../../../shared/types";
import { Badge } from "../../components/ui";
import * as m from "../../paraglide/messages.js";

export interface MarketplaceViewProps {
	plugins: readonly PluginSummary[];
	onToggle: (id: PluginId, enabled: boolean) => Promise<void>;
}

function getPluginName(id: PluginId): string {
	switch (id) {
		case "workspace-hub":
			return m.plugin_workspace_hub_name();
		case "knowledge-hub":
			return m.plugin_knowledge_hub_name();
		case "web-research":
			return m.plugin_web_research_name();
	}
}

function getPluginDesc(id: PluginId): string {
	switch (id) {
		case "workspace-hub":
			return m.plugin_workspace_hub_desc();
		case "knowledge-hub":
			return m.plugin_knowledge_hub_desc();
		case "web-research":
			return m.plugin_web_research_desc();
	}
}

function getCategoryLabel(category: PluginSummary["category"]): string {
	switch (category) {
		case "operations":
			return m.marketplace_category_operations();
		case "knowledge":
			return m.marketplace_category_knowledge();
		case "research":
			return m.marketplace_category_research();
	}
}

function PluginIcon({ id }: { id: PluginId }) {
	switch (id) {
		case "workspace-hub":
			return <Kanban size={20} weight="regular" aria-hidden="true" />;
		case "knowledge-hub":
			return <BookOpen size={20} weight="regular" aria-hidden="true" />;
		case "web-research":
			return <GlobeHemisphereWest size={20} weight="regular" aria-hidden="true" />;
	}
}

function tierTone(tier: 0 | 1 | 2 | 3) {
	if (tier === 3) return "danger" as const;
	if (tier === 2) return "warn" as const;
	if (tier === 1) return "safe" as const;
	return "neutral" as const;
}

export function MarketplaceView({ plugins, onToggle }: MarketplaceViewProps) {
	const [busyId, setBusyId] = useState<PluginId | null>(null);
	const enabledCount = plugins.filter((p) => p.enabled).length;

	const handleToggle = async (plugin: PluginSummary) => {
		setBusyId(plugin.id);
		try {
			await onToggle(plugin.id, !plugin.enabled);
		} finally {
			setBusyId(null);
		}
	};

	return (
		<div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-4 pt-14 pb-10 sm:px-6 md:pt-8">
			<header className="flex flex-col gap-1">
				<h1
					className="text-[20px] font-medium tracking-[-0.02em]"
					style={{ color: "var(--ink-primary)" }}
				>
					{m.marketplace_title()}
				</h1>
				<p className="text-[14px]" style={{ color: "var(--ink-secondary)" }}>
					{m.marketplace_subtitle()}
				</p>
			</header>

			{enabledCount === 0 && (
				<div
					className="rounded-[10px] border px-4 py-3 text-[13.5px]"
					style={{
						backgroundColor: "var(--status-warn-soft)",
						borderColor: "color-mix(in oklch, var(--status-warn) 30%, transparent)",
						color: "var(--ink-primary)",
					}}
				>
					{m.marketplace_standalone_note()}
				</div>
			)}

			<div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
				{plugins.map((plugin) => {
					const name = getPluginName(plugin.id);
					const missingKey = plugin.availability.status === "missing_api_key";
					const isBusy = busyId === plugin.id;

					return (
						<article
							key={plugin.id}
							className="flex flex-col justify-between gap-4 rounded-[10px] border p-5"
							style={{
								backgroundColor: "var(--bg-surface)",
								borderColor: "var(--border-hairline)",
							}}
						>
							<div className="flex flex-col gap-3">
								<div className="flex items-start justify-between gap-3">
									<div className="flex min-w-0 items-center gap-3">
										<div
											className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] border"
											style={{
												backgroundColor: "var(--bg-canvas)",
												borderColor: "var(--border-hairline)",
												color: plugin.enabled ? "var(--accent-primary)" : "var(--ink-muted)",
											}}
										>
											<PluginIcon id={plugin.id} />
										</div>
										<div className="min-w-0">
											<h2
												className="truncate text-[15px] font-medium tracking-[-0.012em]"
												style={{ color: "var(--ink-primary)" }}
											>
												{name}
											</h2>
											<span className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
												{getCategoryLabel(plugin.category)}
											</span>
										</div>
									</div>

									{/* Accessible switch */}
									<button
										type="button"
										role="switch"
										aria-checked={plugin.enabled}
										aria-label={m.marketplace_toggle_label({ name })}
										disabled={isBusy}
										onClick={() => void handleToggle(plugin)}
										className="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border p-0.5 transition-[background-color,border-color,opacity] duration-150 disabled:cursor-not-allowed disabled:opacity-55"
										style={{
											backgroundColor: plugin.enabled
												? "var(--accent-primary)"
												: "var(--bg-surface-active)",
											borderColor: plugin.enabled ? "transparent" : "var(--border-strong)",
										}}
									>
										<span
											aria-hidden="true"
											className="h-4.5 w-4.5 rounded-full transition-[transform] duration-150"
											style={{
												backgroundColor: plugin.enabled
													? "var(--accent-primary-ink)"
													: "var(--bg-surface)",
												transform: plugin.enabled ? "translateX(20px)" : "translateX(0)",
											}}
										/>
									</button>
								</div>

								<p
									className="text-[13.5px] leading-relaxed"
									style={{ color: "var(--ink-secondary)" }}
								>
									{getPluginDesc(plugin.id)}
								</p>

								<div className="flex flex-wrap items-center gap-2">
									<Badge tone={plugin.enabled ? "accent" : "neutral"}>
										{plugin.enabled ? m.marketplace_enabled() : m.marketplace_disabled()}
									</Badge>
									{missingKey ? (
										<Badge tone="warn">
											<Key size={12} weight="regular" aria-hidden="true" />
											{m.marketplace_status_missing_key()}
										</Badge>
									) : (
										<Badge tone="safe">{m.marketplace_status_ready()}</Badge>
									)}
								</div>

								{missingKey && plugin.availability.status === "missing_api_key" && (
									<p
										className="rounded-[8px] border px-3 py-2 text-[12px]"
										style={{
											backgroundColor: "var(--status-warn-soft)",
											borderColor: "color-mix(in oklch, var(--status-warn) 25%, transparent)",
											color: "var(--ink-secondary)",
										}}
									>
										{m.marketplace_missing_key_hint({ envVar: plugin.availability.envVar })}
									</p>
								)}
							</div>

							<div
								className="flex flex-col gap-2 border-t pt-3"
								style={{ borderColor: "var(--border-hairline)" }}
							>
								<span className="text-[12px] font-medium" style={{ color: "var(--ink-muted)" }}>
									{m.marketplace_scopes_label()}
								</span>
								<div className="flex flex-wrap gap-1.5">
									{plugin.toolScopes.map((scope) => (
										<Badge key={scope.name} tone={tierTone(scope.riskTier)} mono>
											<span>{scope.name}</span>
											<span className="opacity-75">
												· {m.marketplace_tier_label({ tier: scope.riskTier })}
											</span>
										</Badge>
									))}
								</div>
							</div>
						</article>
					);
				})}
			</div>
		</div>
	);
}
