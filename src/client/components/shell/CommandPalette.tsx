import {
	BookOpen,
	ChatTeardropText,
	ClockClockwise,
	Desktop,
	Kanban,
	MagnifyingGlass,
	Moon,
	Storefront,
	Sun,
	Translate,
	Tray,
} from "@phosphor-icons/react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { toLocaleLower } from "../../../shared/i18n/format";
import * as m from "../../paraglide/messages.js";
import { useLocale } from "../../providers/LocaleProvider";
import { useShell } from "../../providers/ShellProvider";
import { useTheme } from "../../providers/ThemeProvider";
import { trapFocusInContainer } from "../ui/Dialog";

interface CommandItem {
	id: string;
	group: string;
	label: string;
	icon: ReactNode;
	run: () => void;
}

export function CommandPalette() {
	const { commandPaletteOpen, setCommandPaletteOpen, setSurface } = useShell();
	const { setPreference } = useTheme();
	const { locale, setAppLocale } = useLocale();
	const [query, setQuery] = useState("");
	const inputRef = useRef<HTMLInputElement>(null);
	const panelRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (!commandPaletteOpen) {
			setQuery("");
			return;
		}
		const previous = document.activeElement as HTMLElement | null;
		inputRef.current?.focus();

		const onKeyDown = (e: KeyboardEvent) => {
			trapFocusInContainer(e, panelRef.current);
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => {
			window.removeEventListener("keydown", onKeyDown, true);
			previous?.focus?.();
		};
	}, [commandPaletteOpen]);

	const items = useMemo<CommandItem[]>(
		() => [
			{
				id: "nav-chat",
				group: m.cmd_group_navigate(),
				label: m.nav_chat(),
				icon: <ChatTeardropText size={16} weight="regular" aria-hidden="true" />,
				run: () => setSurface("chat"),
			},
			{
				id: "nav-inbox",
				group: m.cmd_group_navigate(),
				label: m.nav_inbox(),
				icon: <Tray size={16} weight="regular" aria-hidden="true" />,
				run: () => setSurface("inbox"),
			},
			{
				id: "nav-workspace",
				group: m.cmd_group_navigate(),
				label: m.nav_workspace(),
				icon: <Kanban size={16} weight="regular" aria-hidden="true" />,
				run: () => setSurface("workspace"),
			},
			{
				id: "nav-knowledge",
				group: m.cmd_group_navigate(),
				label: m.nav_knowledge(),
				icon: <BookOpen size={16} weight="regular" aria-hidden="true" />,
				run: () => setSurface("knowledge"),
			},
			{
				id: "nav-automations",
				group: m.cmd_group_navigate(),
				label: m.nav_automations(),
				icon: <ClockClockwise size={16} weight="regular" aria-hidden="true" />,
				run: () => setSurface("automations"),
			},
			{
				id: "nav-marketplace",
				group: m.cmd_group_navigate(),
				label: m.nav_marketplace(),
				icon: <Storefront size={16} weight="regular" aria-hidden="true" />,
				run: () => setSurface("marketplace"),
			},
			{
				id: "theme-light",
				group: m.cmd_group_theme(),
				label: `${m.theme_label()}: ${m.theme_light()}`,
				icon: <Sun size={16} weight="regular" aria-hidden="true" />,
				run: () => setPreference("light"),
			},
			{
				id: "theme-dark",
				group: m.cmd_group_theme(),
				label: `${m.theme_label()}: ${m.theme_dark()}`,
				icon: <Moon size={16} weight="regular" aria-hidden="true" />,
				run: () => setPreference("dark"),
			},
			{
				id: "theme-system",
				group: m.cmd_group_theme(),
				label: `${m.theme_label()}: ${m.theme_system()}`,
				icon: <Desktop size={16} weight="regular" aria-hidden="true" />,
				run: () => setPreference("system"),
			},
			{
				id: "locale-en",
				group: m.cmd_group_locale(),
				label: `${m.locale_label()}: ${m.locale_en()}`,
				icon: <Translate size={16} weight="regular" aria-hidden="true" />,
				run: () => void setAppLocale("en"),
			},
			{
				id: "locale-tr",
				group: m.cmd_group_locale(),
				label: `${m.locale_label()}: ${m.locale_tr()}`,
				icon: <Translate size={16} weight="regular" aria-hidden="true" />,
				run: () => void setAppLocale("tr"),
			},
		],
		[setSurface, setPreference, setAppLocale],
	);

	const filtered = useMemo(() => {
		const q = toLocaleLower(query.trim(), locale);
		if (!q) return items;
		return items.filter(
			(it) =>
				toLocaleLower(it.label, locale).includes(q) || toLocaleLower(it.group, locale).includes(q),
		);
	}, [items, query, locale]);

	if (!commandPaletteOpen) return null;

	return (
		<div
			className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]"
			style={{ backgroundColor: "var(--backdrop-scrim)" }}
		>
			<button
				type="button"
				tabIndex={-1}
				aria-label={m.common_close()}
				onClick={() => setCommandPaletteOpen(false)}
				className="fixed inset-0 cursor-default border-0 bg-transparent p-0"
			/>
			<div
				ref={panelRef}
				role="dialog"
				aria-modal="true"
				aria-label={m.nav_command_palette()}
				className="relative z-10 w-full max-w-[520px] overflow-hidden rounded-[10px] border"
				style={{
					backgroundColor: "var(--bg-surface)",
					borderColor: "var(--border-hairline)",
					boxShadow: "var(--shadow-overlay)",
				}}
			>
				<div
					className="flex items-center gap-2 border-b px-3.5 py-2.5"
					style={{ borderColor: "var(--border-hairline)" }}
				>
					<MagnifyingGlass
						size={16}
						weight="regular"
						aria-hidden="true"
						style={{ color: "var(--ink-muted)", flexShrink: 0 }}
					/>
					<input
						ref={inputRef}
						type="text"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						placeholder={m.cmd_placeholder()}
						className="h-7 w-full rounded-[4px] bg-transparent px-1 text-[14px] placeholder:text-[var(--ink-muted)]"
						style={{ color: "var(--ink-primary)" }}
					/>
					<span className="font-mono text-[12px]" style={{ color: "var(--ink-muted)" }}>
						Esc
					</span>
				</div>
				<div className="max-h-[340px] overflow-y-auto p-1.5">
					{filtered.length === 0 ? (
						<p className="px-3 py-6 text-center text-[13px]" style={{ color: "var(--ink-muted)" }}>
							{m.cmd_empty()}
						</p>
					) : (
						filtered.map((item) => (
							<button
								key={item.id}
								type="button"
								onClick={() => {
									item.run();
									setCommandPaletteOpen(false);
								}}
								className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-[6px] px-3 py-2 text-left text-[13.5px] transition-[background-color] duration-150 hover:bg-[var(--bg-surface-active)]"
								style={{ color: "var(--ink-primary)" }}
							>
								<span className="flex min-w-0 items-center gap-2.5">
									<span style={{ color: "var(--ink-secondary)" }}>{item.icon}</span>
									<span className="truncate">{item.label}</span>
								</span>
								<span className="shrink-0 text-[12px]" style={{ color: "var(--ink-muted)" }}>
									{item.group}
								</span>
							</button>
						))
					)}
				</div>
			</div>
		</div>
	);
}
