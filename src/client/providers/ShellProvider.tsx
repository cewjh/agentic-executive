import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";

export type AppSurface =
	"chat" | "inbox" | "workspace" | "knowledge" | "automations" | "marketplace";

export type SidePaneTarget =
	| { kind: "task"; taskId: string }
	| { kind: "member"; userId: string }
	| { kind: "workspace" }
	| { kind: "kb-doc"; documentId: string }
	| { kind: "kb-memory"; memoryId: string }
	| null;

export interface ToastItem {
	id: string;
	message: string;
	tone: "neutral" | "safe" | "warn" | "danger";
	undoAuditId?: string;
	undoScope?: "workspace" | "kb";
}

interface ShellContextValue {
	surface: AppSurface;
	setSurface: (surface: AppSurface) => void;
	railCollapsed: boolean;
	toggleRail: () => void;
	mobileDrawerOpen: boolean;
	setMobileDrawerOpen: (open: boolean) => void;
	commandPaletteOpen: boolean;
	setCommandPaletteOpen: (open: boolean) => void;
	sidePane: SidePaneTarget;
	openSidePane: (target: NonNullable<SidePaneTarget>) => void;
	closeSidePane: () => void;
	sidePaneWidth: number;
	setSidePaneWidth: (width: number) => void;
	toasts: readonly ToastItem[];
	pushToast: (toast: Omit<ToastItem, "id">) => void;
	dismissToast: (id: string) => void;
	pendingChatDraft: { text: string; id: string } | null;
	openChatWithContext: (text: string) => void;
	clearPendingChatDraft: () => void;
}

const ShellContext = createContext<ShellContextValue | null>(null);

function clampPaneWidth(width: number): number {
	const maxW =
		typeof window === "undefined" ? 720 : Math.max(360, Math.round(window.innerWidth * 0.52));
	return Math.max(360, Math.min(maxW, Math.round(width)));
}

export function ShellProvider({ children }: { children: ReactNode }) {
	const [surface, setSurface] = useState<AppSurface>("chat");
	const [railCollapsed, setRailCollapsed] = useState(false);
	const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
	const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
	const [sidePane, setSidePane] = useState<SidePaneTarget>(null);
	const [sidePaneWidth, setSidePaneWidthRaw] = useState(440);
	const [toasts, setToasts] = useState<ToastItem[]>([]);
	const [pendingChatDraft, setPendingChatDraft] = useState<{ text: string; id: string } | null>(
		null,
	);

	const openChatWithContext = useCallback((text: string) => {
		const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
		setPendingChatDraft({ text, id });
		setSurface("chat");
	}, []);

	const clearPendingChatDraft = useCallback(() => {
		setPendingChatDraft(null);
	}, []);

	const toggleRail = useCallback(() => setRailCollapsed((c) => !c), []);
	const openSidePane = useCallback((target: NonNullable<SidePaneTarget>) => {
		setSidePane(target);
	}, []);
	const closeSidePane = useCallback(() => setSidePane(null), []);
	const setSidePaneWidth = useCallback((width: number) => {
		setSidePaneWidthRaw(clampPaneWidth(width));
	}, []);

	const dismissToast = useCallback((id: string) => {
		setToasts((prev) => prev.filter((t) => t.id !== id));
	}, []);

	const pushToast = useCallback((toast: Omit<ToastItem, "id">) => {
		const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
		setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
		window.setTimeout(
			() => {
				setToasts((prev) => prev.filter((t) => t.id !== id));
			},
			toast.undoAuditId ? 8000 : 4000,
		);
	}, []);

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
				e.preventDefault();
				setCommandPaletteOpen((open) => !open);
				return;
			}
			if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
				e.preventDefault();
				setRailCollapsed((c) => !c);
				return;
			}
			if (e.key === "Escape") {
				if (commandPaletteOpen) {
					setCommandPaletteOpen(false);
				} else if (mobileDrawerOpen) {
					setMobileDrawerOpen(false);
				} else if (sidePane) {
					setSidePane(null);
				}
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [commandPaletteOpen, mobileDrawerOpen, sidePane]);

	return (
		<ShellContext.Provider
			value={{
				surface,
				setSurface,
				railCollapsed,
				toggleRail,
				mobileDrawerOpen,
				setMobileDrawerOpen,
				commandPaletteOpen,
				setCommandPaletteOpen,
				sidePane,
				openSidePane,
				closeSidePane,
				sidePaneWidth,
				setSidePaneWidth,
				toasts,
				pushToast,
				dismissToast,
				pendingChatDraft,
				openChatWithContext,
				clearPendingChatDraft,
			}}
		>
			{children}
		</ShellContext.Provider>
	);
}

export function useShell(): ShellContextValue {
	const ctx = useContext(ShellContext);
	if (!ctx) {
		throw new Error("useShell must be used inside ShellProvider");
	}
	return ctx;
}
