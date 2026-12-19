import { X } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useId, useRef } from "react";

export interface DialogProps {
	open: boolean;
	onClose: () => void;
	title: string;
	closeLabel: string;
	maxWidth?: string;
	children: ReactNode;
}

const FOCUSABLE_SELECTOR =
	'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function trapFocusInContainer(e: KeyboardEvent, container: HTMLElement | null) {
	if (e.key !== "Tab" || !container) return;
	const focusable = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
	if (focusable.length === 0) {
		e.preventDefault();
		container.focus();
		return;
	}
	const first = focusable[0];
	const last = focusable[focusable.length - 1];
	const active = document.activeElement as HTMLElement | null;
	if (e.shiftKey && (active === first || active === container || !container.contains(active))) {
		e.preventDefault();
		last?.focus();
	} else if (!e.shiftKey && (active === last || !container.contains(active))) {
		e.preventDefault();
		first?.focus();
	}
}

export function Dialog({
	open,
	onClose,
	title,
	closeLabel,
	maxWidth = "520px",
	children,
}: DialogProps) {
	const titleId = useId();
	const panelRef = useRef<HTMLDivElement>(null);
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;

	useEffect(() => {
		if (!open) return;
		const previous = document.activeElement as HTMLElement | null;
		panelRef.current?.focus();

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

	return (
		<div
			className="fixed inset-0 z-50 flex items-center justify-center p-4"
			style={{ backgroundColor: "var(--backdrop-scrim)" }}
		>
			<button
				type="button"
				tabIndex={-1}
				aria-label={closeLabel}
				onClick={onClose}
				className="fixed inset-0 cursor-default border-0 bg-transparent p-0"
			/>
			<div
				ref={panelRef}
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
				tabIndex={-1}
				className="relative z-10 w-full rounded-[10px] border p-5"
				style={{
					maxWidth,
					backgroundColor: "var(--bg-surface)",
					borderColor: "var(--border-hairline)",
					boxShadow: "var(--shadow-overlay)",
				}}
			>
				<div className="mb-4 flex items-center justify-between gap-3">
					<h2
						id={titleId}
						className="min-w-0 truncate text-[16px] font-medium tracking-[-0.015em]"
						style={{ color: "var(--ink-primary)" }}
					>
						{title}
					</h2>
					<button
						type="button"
						aria-label={closeLabel}
						onClick={onClose}
						className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[6px] transition-[background-color,color] duration-150 hover:bg-[var(--bg-surface-active)]"
						style={{ color: "var(--ink-secondary)" }}
					>
						<X size={16} weight="regular" aria-hidden="true" />
					</button>
				</div>
				{children}
			</div>
		</div>
	);
}
