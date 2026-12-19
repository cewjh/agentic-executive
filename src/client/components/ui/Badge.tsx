import type { ReactNode } from "react";

export type BadgeTone = "neutral" | "accent" | "safe" | "warn" | "danger";

export interface BadgeProps {
	tone?: BadgeTone;
	mono?: boolean;
	className?: string;
	children: ReactNode;
}

const toneStyles: Record<BadgeTone, { backgroundColor: string; color: string }> = {
	neutral: {
		backgroundColor: "var(--bg-surface-active)",
		color: "var(--ink-secondary)",
	},
	accent: {
		backgroundColor: "var(--accent-primary-soft)",
		color: "var(--accent-primary)",
	},
	safe: {
		backgroundColor: "var(--status-safe-soft)",
		color: "var(--status-safe)",
	},
	warn: {
		backgroundColor: "var(--status-warn-soft)",
		color: "var(--status-warn)",
	},
	danger: {
		backgroundColor: "var(--status-danger-soft)",
		color: "var(--status-danger)",
	},
};

export function Badge({ tone = "neutral", mono = false, className = "", children }: BadgeProps) {
	return (
		<span
			className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[12px] font-medium leading-[1.33] ${mono ? "font-mono tabular-nums" : "tabular-nums"} ${className}`}
			style={toneStyles[tone]}
		>
			{children}
		</span>
	);
}
