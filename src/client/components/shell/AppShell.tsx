import type { ReactNode } from "react";
import type { PluginId } from "../../../shared/constants";
import * as m from "../../paraglide/messages.js";
import { useShell } from "../../providers/ShellProvider";
import { ToastStack } from "../ui/Toast";
import { CommandPalette } from "./CommandPalette";
import { LeftRail } from "./LeftRail";
import { SplitSidePane } from "./SplitSidePane";

export interface AppShellProps {
	enabledPlugins: ReadonlySet<PluginId>;
	sessionTtlHours?: number;
	onResetSession?: () => Promise<void>;
	inboxUnreadPassiveCount?: number;
	inboxUnreadAlertCount?: number;
	activeScheduleCount?: number;
	sidePaneTitle: string;
	sidePaneContent: ReactNode;
	onSidePaneExpandFull: () => void;
	onUndoToast: (auditId: string, toastId: string) => void;
	children: ReactNode;
}

export function AppShell({
	enabledPlugins,
	sessionTtlHours,
	onResetSession,
	inboxUnreadPassiveCount = 0,
	inboxUnreadAlertCount = 0,
	activeScheduleCount = 0,
	sidePaneTitle,
	sidePaneContent,
	onSidePaneExpandFull,
	onUndoToast,
	children,
}: AppShellProps) {
	const { toasts, dismissToast } = useShell();

	return (
		<div
			className="flex h-full w-full overflow-hidden"
			style={{ backgroundColor: "var(--bg-canvas)", color: "var(--ink-primary)" }}
		>
			<LeftRail
				enabledPlugins={enabledPlugins}
				sessionTtlHours={sessionTtlHours}
				onResetSession={onResetSession}
				inboxUnreadPassiveCount={inboxUnreadPassiveCount}
				inboxUnreadAlertCount={inboxUnreadAlertCount}
				activeScheduleCount={activeScheduleCount}
			/>
			<main className="min-w-0 flex-1 overflow-y-auto">{children}</main>
			<SplitSidePane title={sidePaneTitle} onExpandFull={onSidePaneExpandFull}>
				{sidePaneContent}
			</SplitSidePane>
			<CommandPalette />
			<ToastStack
				toasts={toasts}
				undoLabel={m.common_undo()}
				dismissLabel={m.common_dismiss()}
				onUndo={onUndoToast}
				onDismiss={dismissToast}
			/>
		</div>
	);
}
