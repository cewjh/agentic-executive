import {
	ArrowCounterClockwise,
	BookOpen,
	ChatTeardropText,
	ClockClockwise,
	Command,
	Desktop,
	Kanban,
	List,
	Moon,
	SidebarSimple,
	Storefront,
	Sun,
	Tray,
	X,
} from "@phosphor-icons/react";
import { useState } from "react";
import { type PluginId, WORKSPACE_TTL_HOURS } from "../../../shared/constants";
import * as m from "../../paraglide/messages.js";
import { useLocale } from "../../providers/LocaleProvider";
import { type AppSurface, useShell } from "../../providers/ShellProvider";
import { type ThemePreference, useTheme } from "../../providers/ThemeProvider";
import { AlertDialog, Button } from "../ui";

export interface LeftRailProps {
	enabledPlugins: ReadonlySet<PluginId>;
	sessionTtlHours?: number;
	onResetSession?: () => Promise<void>;
	inboxUnreadPassiveCount?: number;
	inboxUnreadAlertCount?: number;
	activeScheduleCount?: number;
}

interface NavEntry {
	id: AppSurface;
	label: () => string;
	icon: typeof ChatTeardropText;
	pluginId?: PluginId;
	group: "primary" | "secondary";
}

const NAV_ENTRIES: readonly NavEntry[] = [
	{ id: "chat", label: () => m.nav_chat(), icon: ChatTeardropText, group: "primary" },
	{ id: "inbox", label: () => m.nav_inbox(), icon: Tray, group: "primary" },
	{
		id: "workspace",
		label: () => m.nav_workspace(),
		icon: Kanban,
		pluginId: "workspace-hub",
		group: "secondary",
	},
	{
		id: "knowledge",
		label: () => m.nav_knowledge(),
		icon: BookOpen,
		pluginId: "knowledge-hub",
		group: "secondary",
	},
	{
		id: "automations",
		label: () => m.nav_automations(),
		icon: ClockClockwise,
		group: "secondary",
	},
	{ id: "marketplace", label: () => m.nav_marketplace(), icon: Storefront, group: "secondary" },
];

export function LeftRail({
	enabledPlugins,
	sessionTtlHours,
	onResetSession,
	inboxUnreadPassiveCount = 0,
	inboxUnreadAlertCount = 0,
	activeScheduleCount = 0,
}: LeftRailProps) {
	const {
		surface,
		setSurface,
		railCollapsed,
		toggleRail,
		mobileDrawerOpen,
		setMobileDrawerOpen,
		setCommandPaletteOpen,
	} = useShell();
	const { locale, setAppLocale } = useLocale();
	const { preference, setPreference } = useTheme();
	const [resetDialogOpen, setResetDialogOpen] = useState(false);
	const [resetting, setResetting] = useState(false);

	const ttlHours = sessionTtlHours ?? WORKSPACE_TTL_HOURS;

	const handleConfirmReset = async () => {
		if (!onResetSession || resetting) return;
		setResetting(true);
		try {
			await onResetSession();
			setResetDialogOpen(false);
			setMobileDrawerOpen(false);
		} finally {
			setResetting(false);
		}
	};

	const handleSelectSurface = (next: AppSurface) => {
		setSurface(next);
		setMobileDrawerOpen(false);
	};

	const renderContent = (compact: boolean, mobile: boolean) => (
		<div className="flex h-full flex-col">
			{/* Header */}
			<div
				className={`flex h-13 shrink-0 items-center border-b px-3 ${compact ? "justify-center" : "justify-between"}`}
				style={{ borderColor: "var(--border-hairline)" }}
			>
				{!compact && (
					<div className="flex min-w-0 items-center gap-2">
						<span
							aria-hidden="true"
							className="h-2 w-2 shrink-0 rounded-full"
							style={{ backgroundColor: "var(--accent-primary)" }}
						/>
						<span
							className="truncate text-[14px] font-medium tracking-[-0.015em]"
							style={{ color: "var(--ink-primary)" }}
						>
							{m.app_name()}
						</span>
					</div>
				)}
				{mobile ? (
					<button
						type="button"
						aria-label={m.nav_close_menu()}
						onClick={() => setMobileDrawerOpen(false)}
						className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[6px] transition-[background-color,color] duration-150 hover:bg-[var(--bg-surface-active)]"
						style={{ color: "var(--ink-secondary)" }}
					>
						<X size={16} weight="regular" aria-hidden="true" />
					</button>
				) : (
					<button
						type="button"
						aria-label={compact ? m.nav_expand_rail() : m.nav_collapse_rail()}
						title={compact ? m.nav_expand_rail() : m.nav_collapse_rail()}
						onClick={toggleRail}
						className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[6px] transition-[background-color,color] duration-150 hover:bg-[var(--bg-surface-active)]"
						style={{ color: "var(--ink-secondary)" }}
					>
						<SidebarSimple size={16} weight="regular" aria-hidden="true" />
					</button>
				)}
			</div>

			{/* Quick Command Trigger */}
			<div className="px-2 pt-3 pb-2">
				<button
					type="button"
					onClick={() => {
						setCommandPaletteOpen(true);
						setMobileDrawerOpen(false);
					}}
					aria-label={m.nav_command_palette()}
					title={m.nav_command_palette()}
					className={`flex h-8 w-full cursor-pointer items-center rounded-[8px] border text-[12px] transition-[background-color,border-color,color] duration-150 hover:bg-[var(--bg-surface-hover)] ${compact ? "justify-center px-0" : "justify-between px-2.5"}`}
					style={{
						backgroundColor: "var(--bg-surface)",
						borderColor: "var(--border-hairline)",
						color: "var(--ink-secondary)",
					}}
				>
					<span className="flex items-center gap-2">
						<Command size={14} weight="regular" aria-hidden="true" />
						{!compact && <span>{m.nav_shortcut_hint()}</span>}
					</span>
					{!compact && (
						<span className="font-mono text-[12px]" style={{ color: "var(--ink-muted)" }}>
							Ctrl+K
						</span>
					)}
				</button>
			</div>

			{/* Surfaces */}
			<nav aria-label={m.nav_section_surfaces()} className="flex-1 overflow-y-auto px-2 py-2">
				{!compact && (
					<div
						className="mb-1.5 px-2.5 text-[12px] font-medium"
						style={{ color: "var(--ink-muted)" }}
					>
						{m.nav_section_surfaces()}
					</div>
				)}
				<div className="flex flex-col gap-0.5">
					{NAV_ENTRIES.map((entry, idx) => {
						const Icon = entry.icon;
						const active = surface === entry.id;
						const pluginOff = entry.pluginId ? !enabledPlugins.has(entry.pluginId) : false;
						const isInbox = entry.id === "inbox";
						const isAutomations = entry.id === "automations";
						const hasAlerts = isInbox && inboxUnreadAlertCount > 0;
						const hasPassiveUnread = isInbox && !hasAlerts && inboxUnreadPassiveCount > 0;
						const showDivider = idx > 0 && NAV_ENTRIES[idx - 1]?.group !== entry.group;
						const accessibleLabel = hasAlerts
							? `${entry.label()} (${m.nav_inbox_unread_alert_aria({ count: inboxUnreadAlertCount })})`
							: hasPassiveUnread
								? `${entry.label()} (${m.nav_inbox_unread_passive_aria({ count: inboxUnreadPassiveCount })})`
								: entry.label();
						return (
							<div key={entry.id} className="flex flex-col">
								{showDivider && (
									<div
										aria-hidden="true"
										className="my-1.5 h-px w-full"
										style={{ backgroundColor: "var(--border-hairline)" }}
									/>
								)}
								<button
									type="button"
									aria-current={active ? "page" : undefined}
									aria-label={accessibleLabel}
									title={compact ? accessibleLabel : undefined}
									onClick={() => handleSelectSurface(entry.id)}
									className={`relative flex h-9 w-full cursor-pointer items-center rounded-[8px] text-[13.5px] font-medium transition-[background-color,color] duration-150 hover:bg-[var(--bg-surface-hover)] ${compact ? "justify-center px-0" : "gap-2.5 px-2.5"}`}
									style={{
										backgroundColor: active ? "var(--bg-surface-active)" : "transparent",
										color: active
											? "var(--ink-primary)"
											: pluginOff
												? "var(--ink-muted)"
												: "var(--ink-secondary)",
									}}
								>
									<span className="relative inline-flex shrink-0 items-center justify-center">
										<Icon
											size={16}
											weight="regular"
											aria-hidden="true"
											style={{ color: active ? "var(--accent-primary)" : undefined, flexShrink: 0 }}
										/>
										{compact && hasAlerts && (
											<span
												aria-live="polite"
												className="absolute -top-2 -right-2.5 inline-flex min-w-[16px] items-center justify-center rounded-full px-1 font-mono text-[12px] font-medium leading-[1.15] tabular-nums"
												style={{
													backgroundColor: "var(--status-danger)",
													color: "var(--accent-primary-ink)",
												}}
											>
												<span aria-hidden="true">
													{inboxUnreadAlertCount > 9 ? "9+" : inboxUnreadAlertCount}
												</span>
												<span className="sr-only">
													{m.nav_inbox_unread_alert_aria({ count: inboxUnreadAlertCount })}
												</span>
											</span>
										)}
										{compact && hasPassiveUnread && (
											<span
												aria-live="polite"
												className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full"
												style={{ backgroundColor: "var(--accent-primary)" }}
											>
												<span className="sr-only">
													{m.nav_inbox_unread_passive_aria({ count: inboxUnreadPassiveCount })}
												</span>
											</span>
										)}
									</span>
									{!compact && (
										<>
											<span className="min-w-0 flex-1 truncate text-left">{entry.label()}</span>
											{hasAlerts && (
												<span
													aria-live="polite"
													className="inline-flex min-w-[20px] shrink-0 items-center justify-center rounded-full px-1.5 py-0.5 font-mono text-[12px] font-medium leading-none tabular-nums"
													style={{
														backgroundColor: "var(--status-danger)",
														color: "var(--accent-primary-ink)",
													}}
												>
													{inboxUnreadAlertCount}
												</span>
											)}
											{hasPassiveUnread && (
												<span
													aria-live="polite"
													className="inline-flex shrink-0 items-center justify-center"
												>
													<span
														aria-hidden="true"
														className="h-2 w-2 rounded-full"
														style={{ backgroundColor: "var(--accent-primary)" }}
													/>
													<span className="sr-only">
														{m.nav_inbox_unread_passive_aria({ count: inboxUnreadPassiveCount })}
													</span>
												</span>
											)}
											{isAutomations && activeScheduleCount > 0 && (
												<span
													className="shrink-0 font-mono text-[12px] tabular-nums"
													style={{ color: "var(--ink-muted)" }}
												>
													{activeScheduleCount}
												</span>
											)}
											{pluginOff && (
												<span
													className="rounded-full px-1.5 py-0.5 text-[12px] leading-none"
													style={{
														backgroundColor: "var(--bg-surface)",
														color: "var(--ink-muted)",
													}}
												>
													{m.nav_plugin_disabled()}
												</span>
											)}
										</>
									)}
								</button>
							</div>
						);
					})}
				</div>
			</nav>

			{/* Footer Controls: Demo Session + Locale + Theme */}
			<div
				className={`flex shrink-0 flex-col gap-2 border-t p-2.5 ${compact ? "items-center" : ""}`}
				style={{ borderColor: "var(--border-hairline)" }}
			>
				{onResetSession &&
					(compact ? (
						<button
							type="button"
							aria-label={m.session_reset_button()}
							title={`${m.session_demo_badge({ hours: ttlHours })} — ${m.session_reset_button()}`}
							onClick={() => setResetDialogOpen(true)}
							className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[6px] border transition-[background-color,color] duration-150 hover:bg-[var(--bg-surface-hover)] hover:text-[var(--ink-primary)]"
							style={{
								backgroundColor: "var(--bg-surface)",
								borderColor: "var(--border-hairline)",
								color: "var(--ink-secondary)",
							}}
						>
							<ArrowCounterClockwise size={14} weight="regular" aria-hidden="true" />
						</button>
					) : (
						<div
							className="flex items-center justify-between gap-2 border-b pb-2"
							style={{ borderColor: "var(--border-hairline)" }}
						>
							<span
								className="truncate text-[12px] tabular-nums"
								style={{ color: "var(--ink-muted)" }}
								title={m.session_demo_tooltip({ hours: ttlHours })}
							>
								{m.session_demo_badge({ hours: ttlHours })}
							</span>
							<button
								type="button"
								aria-label={m.session_reset_button()}
								title={m.session_reset_button()}
								onClick={() => setResetDialogOpen(true)}
								className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border transition-[background-color,color] duration-150 hover:bg-[var(--bg-surface-hover)] hover:text-[var(--ink-primary)]"
								style={{
									backgroundColor: "var(--bg-surface)",
									borderColor: "var(--border-hairline)",
									color: "var(--ink-secondary)",
								}}
							>
								<ArrowCounterClockwise size={13} weight="regular" aria-hidden="true" />
							</button>
						</div>
					))}

				{/* Language Switch */}
				{compact ? (
					<button
						type="button"
						aria-label={m.locale_label()}
						title={m.locale_label()}
						onClick={() => void setAppLocale(locale === "en" ? "tr" : "en")}
						className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[6px] border font-mono text-[12px] font-medium transition-[background-color] duration-150 hover:bg-[var(--bg-surface-hover)]"
						style={{
							backgroundColor: "var(--bg-surface)",
							borderColor: "var(--border-hairline)",
							color: "var(--ink-primary)",
						}}
					>
						{locale === "en" ? m.locale_en() : m.locale_tr()}
					</button>
				) : (
					<fieldset
						className="m-0 flex items-center justify-between gap-2 border-0 p-0"
						aria-label={m.locale_label()}
					>
						<span className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
							{m.locale_label()}
						</span>
						<div
							className="inline-flex rounded-[6px] border p-0.5"
							style={{
								backgroundColor: "var(--bg-surface)",
								borderColor: "var(--border-hairline)",
							}}
						>
							{(["en", "tr"] as const).map((code) => {
								const selected = locale === code;
								return (
									<button
										key={code}
										type="button"
										aria-pressed={selected}
										onClick={() => void setAppLocale(code)}
										className="cursor-pointer rounded-[4px] px-2 py-0.5 font-mono text-[12px] font-medium transition-[background-color,color] duration-150"
										style={{
											backgroundColor: selected ? "var(--bg-surface-active)" : "transparent",
											color: selected ? "var(--ink-primary)" : "var(--ink-secondary)",
										}}
									>
										{code === "en" ? m.locale_en() : m.locale_tr()}
									</button>
								);
							})}
						</div>
					</fieldset>
				)}

				{/* Theme Switch */}
				{compact ? (
					<button
						type="button"
						aria-label={m.theme_label()}
						title={m.theme_label()}
						onClick={() => {
							const order: ThemePreference[] = ["light", "dark", "system"];
							const next = order[(order.indexOf(preference) + 1) % order.length] ?? "light";
							setPreference(next);
						}}
						className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[6px] border transition-[background-color] duration-150 hover:bg-[var(--bg-surface-hover)]"
						style={{
							backgroundColor: "var(--bg-surface)",
							borderColor: "var(--border-hairline)",
							color: "var(--ink-secondary)",
						}}
					>
						{preference === "dark" ? (
							<Moon size={15} weight="regular" aria-hidden="true" />
						) : preference === "light" ? (
							<Sun size={15} weight="regular" aria-hidden="true" />
						) : (
							<Desktop size={15} weight="regular" aria-hidden="true" />
						)}
					</button>
				) : (
					<fieldset
						className="m-0 flex items-center justify-between gap-2 border-0 p-0"
						aria-label={m.theme_label()}
					>
						<span className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
							{m.theme_label()}
						</span>
						<div
							className="inline-flex rounded-[6px] border p-0.5"
							style={{
								backgroundColor: "var(--bg-surface)",
								borderColor: "var(--border-hairline)",
							}}
						>
							{(
								[
									{ id: "light", label: () => m.theme_light(), Icon: Sun },
									{ id: "dark", label: () => m.theme_dark(), Icon: Moon },
									{ id: "system", label: () => m.theme_system(), Icon: Desktop },
								] as const
							).map(({ id, label, Icon }) => {
								const selected = preference === id;
								return (
									<button
										key={id}
										type="button"
										aria-pressed={selected}
										aria-label={label()}
										title={label()}
										onClick={() => setPreference(id)}
										className="inline-flex h-6 w-7 cursor-pointer items-center justify-center rounded-[4px] transition-[background-color,color] duration-150"
										style={{
											backgroundColor: selected ? "var(--bg-surface-active)" : "transparent",
											color: selected ? "var(--ink-primary)" : "var(--ink-secondary)",
										}}
									>
										<Icon size={14} weight="regular" aria-hidden="true" />
									</button>
								);
							})}
						</div>
					</fieldset>
				)}
			</div>
		</div>
	);

	return (
		<>
			{/* Mobile top-left trigger */}
			<div className="fixed top-2.5 left-2.5 z-30 md:hidden">
				<button
					type="button"
					aria-label={m.nav_open_menu()}
					onClick={() => setMobileDrawerOpen(true)}
					className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[8px] border transition-[background-color] duration-150 hover:bg-[var(--bg-surface-hover)]"
					style={{
						backgroundColor: "var(--bg-surface)",
						borderColor: "var(--border-hairline)",
						color: "var(--ink-primary)",
					}}
				>
					<List size={18} weight="regular" aria-hidden="true" />
				</button>
			</div>

			{/* Tablet icon rail (768–1199px) OR collapsed desktop */}
			<aside
				className={`hidden h-full shrink-0 border-r transition-[width] duration-150 ease-out md:block ${railCollapsed ? "w-[56px]" : "w-[56px] xl:w-[232px]"}`}
				style={{
					backgroundColor: "var(--bg-rail)",
					borderColor: "var(--border-hairline)",
				}}
			>
				<div className="h-full xl:hidden">{renderContent(true, false)}</div>
				<div className="hidden h-full xl:block">{renderContent(railCollapsed, false)}</div>
			</aside>

			{/* Mobile slide-over drawer (<768px) */}
			{mobileDrawerOpen && (
				<div
					className="fixed inset-0 z-40 flex md:hidden"
					style={{ backgroundColor: "var(--backdrop-scrim)" }}
				>
					<aside
						className="h-full w-[260px] max-w-[82vw] border-r"
						style={{
							backgroundColor: "var(--bg-rail)",
							borderColor: "var(--border-hairline)",
							boxShadow: "var(--shadow-overlay)",
						}}
					>
						{renderContent(false, true)}
					</aside>
					<button
						type="button"
						aria-label={m.nav_close_menu()}
						onClick={() => setMobileDrawerOpen(false)}
						className="flex-1 cursor-default border-0 bg-transparent p-0"
					/>
				</div>
			)}

			<AlertDialog
				open={resetDialogOpen}
				onClose={() => {
					if (!resetting) setResetDialogOpen(false);
				}}
				title={m.session_reset_dialog_title()}
				closeLabel={m.common_close()}
				tone="warn"
			>
				<div className="flex flex-col gap-4">
					<p className="text-[13.5px] leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
						{m.session_reset_dialog_body()}
					</p>
					<div className="flex items-center justify-end gap-2">
						<Button
							variant="secondary"
							size="sm"
							disabled={resetting}
							onClick={() => setResetDialogOpen(false)}
						>
							{m.common_cancel()}
						</Button>
						<Button
							variant="danger"
							size="sm"
							disabled={resetting}
							onClick={() => void handleConfirmReset()}
						>
							<ArrowCounterClockwise size={14} weight="regular" aria-hidden="true" />
							{m.session_reset_confirm()}
						</Button>
					</div>
				</div>
			</AlertDialog>
		</>
	);
}
