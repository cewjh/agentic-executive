import { WarningCircle, X } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useId, useRef } from "react";
import { trapFocusInContainer } from "./Dialog";

export interface AlertDialogProps {
	open: boolean;
	onClose: () => void;
	title: string;
	closeLabel: string;
	tone?: "warn" | "danger";
	children: ReactNode;
}

/**
 * Structurally distinct Tier-3 AlertDialog.
 * Focuses the safe close button on open — never a destructive confirm button.
 */
export function AlertDialog({
	open,
	onClose,
	title,
	closeLabel,
	tone = "danger",
	children,
}: AlertDialogProps) {
	const titleId = useId();
	const panelRef = useRef<HTMLDivElement>(null);
	const safeFocusRef = useRef<HTMLButtonElement>(null);
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;

	useEffect(() => {
		if (!open) return;
		const previous = document.activeElement as HTMLElement | null;
		safeFocusRef.current?.focus();

		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.stopPropagation();
				onCloseRef.current();
				return;
			}
			trapFocusInContainer(e, panelRef.current);
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => {
			window.removeEventListener("keydown", onKeyDown, true);
			previous?.focus?.();
		};
	}, [open]);

	if (!open) return null;

	const accentColor = tone === "danger" ? "var(--status-danger)" : "var(--status-warn)";
	const softBg = tone === "danger" ? "var(--status-danger-soft)" : "var(--status-warn-soft)";

	return (
		<div
			className="fixed inset-0 z-50 flex items-center justify-center p-4"
			style={{ backgroundColor: "var(--backdrop-scrim)" }}
		>
			<div
				ref={panelRef}
				role="alertdialog"
				aria-modal="true"
				aria-labelledby={titleId}
				className="relative z-10 w-full max-w-[560px] overflow-hidden rounded-[10px] border"
				style={{
					backgroundColor: "var(--bg-surface)",
					borderColor: "var(--border-hairline)",
					borderLeft: `3px solid ${accentColor}`,
					boxShadow: "var(--shadow-overlay)",
				}}
			>
				<div
					className="flex items-center justify-between gap-3 border-b px-5 py-3.5"
					style={{ backgroundColor: softBg, borderColor: "var(--border-hairline)" }}
				>
					<div className="flex min-w-0 items-center gap-2">
						<WarningCircle
							size={18}
							weight="regular"
							aria-hidden="true"
							style={{ color: accentColor, flexShrink: 0 }}
						/>
						<h2
							id={titleId}
							className="truncate text-[15px] font-medium tracking-[-0.012em]"
							style={{ color: "var(--ink-primary)" }}
						>
							{title}
						</h2>
					</div>
					<button
						ref={safeFocusRef}
						type="button"
						aria-label={closeLabel}
						onClick={onClose}
						className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[6px] transition-[background-color,color] duration-150 hover:bg-[var(--bg-surface-active)]"
						style={{ color: "var(--ink-secondary)" }}
					>
						<X size={16} weight="regular" aria-hidden="true" />
					</button>
				</div>
				<div className="p-5">{children}</div>
			</div>
		</div>
	);
}
