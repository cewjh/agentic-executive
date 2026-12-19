import { ArrowCounterClockwise, X } from "@phosphor-icons/react";
import type { ToastItem } from "../../providers/ShellProvider";

export interface ToastStackProps {
	toasts: readonly ToastItem[];
	undoLabel: string;
	dismissLabel: string;
	onUndo: (auditId: string, toastId: string) => void;
	onDismiss: (id: string) => void;
}

export function ToastStack({
	toasts,
	undoLabel,
	dismissLabel,
	onUndo,
	onDismiss,
}: ToastStackProps) {
	if (toasts.length === 0) return null;

	return (
		<div
			aria-live="polite"
			aria-atomic="false"
			className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-full max-w-[380px] flex-col gap-2"
		>
			{toasts.map((toast) => {
				const dotColor =
					toast.tone === "safe"
						? "var(--status-safe)"
						: toast.tone === "warn"
							? "var(--status-warn)"
							: toast.tone === "danger"
								? "var(--status-danger)"
								: "var(--accent-primary)";
				return (
					<div
						key={toast.id}
						className="pointer-events-auto flex items-center gap-2.5 rounded-[10px] border px-3.5 py-2.5 text-[13px]"
						style={{
							backgroundColor: "var(--bg-surface)",
							borderColor: "var(--border-hairline)",
							boxShadow: "var(--shadow-overlay)",
							color: "var(--ink-primary)",
						}}
					>
						<span
							aria-hidden="true"
							className="h-2 w-2 shrink-0 rounded-full"
							style={{ backgroundColor: dotColor }}
						/>
						<span className="min-w-0 flex-1 break-words">{toast.message}</span>
						{toast.undoAuditId && (
							<button
								type="button"
								onClick={() => onUndo(toast.undoAuditId as string, toast.id)}
								className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-[6px] border px-2 text-[12px] font-medium transition-[background-color,color] duration-150 hover:bg-[var(--bg-surface-active)]"
								style={{
									borderColor: "var(--border-strong)",
									color: "var(--accent-primary)",
								}}
							>
								<ArrowCounterClockwise size={14} weight="regular" aria-hidden="true" />
								{undoLabel}
							</button>
						)}
						<button
							type="button"
							aria-label={dismissLabel}
							onClick={() => onDismiss(toast.id)}
							className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] transition-[background-color,color] duration-150 hover:bg-[var(--bg-surface-active)]"
							style={{ color: "var(--ink-secondary)" }}
						>
							<X size={14} weight="regular" aria-hidden="true" />
						</button>
					</div>
				);
			})}
		</div>
	);
}
