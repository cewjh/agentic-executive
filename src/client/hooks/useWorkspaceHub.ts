import { useAgent } from "agents/react";
import { useEffect, useRef, useState } from "react";
import type { WorkspaceHubState } from "../../shared/types";

export const EMPTY_WORKSPACE_HUB_STATE: WorkspaceHubState = {
	unreadPassiveCount: 0,
	unreadAlertCount: 0,
	activeScheduleCount: 0,
	revision: 0,
	lastEventAt: "",
};

export interface UseWorkspaceHubResult {
	hubState: WorkspaceHubState;
	connected: boolean;
}

/**
 * Connects to the workspace-scoped `WorkspaceHubAgent` Durable Object via hibernatable
 * WebSocket for live badge counts and background revision sync.
 * Callers with a nullable `workspaceId` should mount `<WorkspaceHubSync>` only once
 * `workspaceId` is non-empty so no socket opens before session bootstrap.
 */
export function useWorkspaceHub(
	workspaceId: string,
	onRevisionChange?: (state: WorkspaceHubState, prevState: WorkspaceHubState | null) => void,
): UseWorkspaceHubResult {
	const [hubState, setHubState] = useState<WorkspaceHubState>(EMPTY_WORKSPACE_HUB_STATE);
	const [connected, setConnected] = useState(false);
	const lastSeenRevisionRef = useRef<number | null>(null);
	const lastSeenStateRef = useRef<WorkspaceHubState | null>(null);
	const activeWorkspaceRef = useRef(workspaceId);
	const onRevisionChangeRef = useRef(onRevisionChange);
	onRevisionChangeRef.current = onRevisionChange;

	useEffect(() => {
		if (activeWorkspaceRef.current === workspaceId) return;
		activeWorkspaceRef.current = workspaceId;
		lastSeenRevisionRef.current = null;
		lastSeenStateRef.current = null;
		setHubState(EMPTY_WORKSPACE_HUB_STATE);
		setConnected(false);
	}, [workspaceId]);

	useAgent<WorkspaceHubState>({
		agent: "workspace-hub-agent",
		name: workspaceId,
		onOpen: () => {
			setConnected(true);
		},
		onClose: () => {
			setConnected(false);
		},
		onStateUpdate: (state) => {
			if (!state || typeof state.revision !== "number") return;
			setHubState(state);
			const prev = lastSeenRevisionRef.current;
			const prevState = lastSeenStateRef.current;
			if (prev === null) {
				// Store initial sync snapshot without firing a redundant refetch right after bootstrap.
				lastSeenRevisionRef.current = state.revision;
				lastSeenStateRef.current = state;
				return;
			}
			if (state.revision > prev) {
				lastSeenRevisionRef.current = state.revision;
				lastSeenStateRef.current = state;
				onRevisionChangeRef.current?.(state, prevState);
			}
		},
	});

	return { hubState, connected };
}

export interface WorkspaceHubSyncProps {
	workspaceId: string;
	onStateChange: (state: WorkspaceHubState, connected: boolean) => void;
	onRevisionChange: (state: WorkspaceHubState, prevState: WorkspaceHubState | null) => void;
}

/**
 * Render-less subscriber component that mounts `useWorkspaceHub` only when a valid
 * `workspaceId` exists, keeping hook order unconditional and avoiding pre-session sockets.
 */
export function WorkspaceHubSync({
	workspaceId,
	onStateChange,
	onRevisionChange,
}: WorkspaceHubSyncProps) {
	const { hubState, connected } = useWorkspaceHub(workspaceId, onRevisionChange);
	const onStateChangeRef = useRef(onStateChange);
	onStateChangeRef.current = onStateChange;

	useEffect(() => {
		onStateChangeRef.current(hubState, connected);
	}, [hubState, connected]);

	return null;
}
