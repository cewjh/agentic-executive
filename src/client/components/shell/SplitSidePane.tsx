import { ArrowsOutSimple, X } from "@phosphor-icons/react";
import { type ReactNode, useRef } from "react";
import * as m from "../../paraglide/messages.js";
import { useShell } from "../../providers/ShellProvider";

export interface SplitSidePaneProps {
	title: string;
	onExpandFull: () => void;
	children: ReactNode;
}

export function SplitSidePane({ title, onExpandFull, children }: SplitSidePaneProps) {
	const { sidePane, closeSidePane, sidePaneWidth, setSidePaneWidth } = useShell();
	const draggingRef = useRef(false);

	if (!sidePane) return null;

	const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
		e.preventDefault();
		draggingRef.current = true;
		const onMove = (moveEvent: PointerEvent) => {
			if (!draggingRef.current) return;
			setSidePaneWidth(window.innerWidth - moveEvent.clientX);
		};
		const onUp = () => {
			draggingRef.current = false;
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			window.removeEventListener("pointercancel", onUp);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
		window.addEventListener("pointercancel", onUp);
	};

	return (
		<aside
			aria-label={title}
			className="fixed inset-y-0 right-0 z-30 flex h-full w-full max-w-[440px] flex-col border-l lg:static lg:max-w-none"
			style={{
				width: `min(100vw, ${sidePaneWidth}px)`,
				backgroundColor: "var(--bg-surface)",
				borderColor: "var(--border-hairline)",
			}}
		>
			{/* Drag handle */}
			<hr
				aria-orientation="vertical"
				aria-label={m.pane_resize()}
				aria-valuenow={sidePaneWidth}
				aria-valuemin={360}
				aria-valuemax={typeof window === "undefined" ? 720 : Math.round(window.innerWidth * 0.52)}
				onPointerDown={startResize}
				className="absolute inset-y-0 left-0 m-0 hidden h-full w-1.5 -translate-x-1/2 cursor-col-resize border-0 bg-transparent transition-[background-color] duration-150 hover:bg-[var(--accent-primary-soft)] lg:block"
			/>

			{/* Header */}
			<div
				className="flex h-13 shrink-0 items-center justify-between gap-2 border-b px-4"
				style={{ borderColor: "var(--border-hairline)" }}
			>
				<h2
					className="min-w-0 truncate text-[14px] font-medium tracking-[-0.012em]"
					style={{ color: "var(--ink-primary)" }}
				>
					{title}
				</h2>
				<div className="flex shrink-0 items-center gap-1">
					<button
						type="button"
						onClick={onExpandFull}
						aria-label={m.pane_expand()}
						title={m.pane_expand()}
						className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-[6px] px-2 text-[12px] font-medium transition-[background-color,color] duration-150 hover:bg-[var(--bg-surface-active)]"
						style={{ color: "var(--ink-secondary)" }}
					>
						<ArrowsOutSimple size={14} weight="regular" aria-hidden="true" />
						<span className="hidden sm:inline">{m.pane_expand()}</span>
					</button>
					<button
						type="button"
						onClick={closeSidePane}
						aria-label={m.pane_close()}
						title={m.pane_close()}
						className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[6px] transition-[background-color,color] duration-150 hover:bg-[var(--bg-surface-active)]"
						style={{ color: "var(--ink-secondary)" }}
					>
						<X size={16} weight="regular" aria-hidden="true" />
					</button>
				</div>
			</div>

			{/* Body */}
			<div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
		</aside>
	);
}
