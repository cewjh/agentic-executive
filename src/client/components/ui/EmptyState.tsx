import type { ReactNode } from "react";

export interface EmptyStateProps {
	icon: ReactNode;
	title: string;
	description?: string;
	action?: ReactNode;
}

export function EmptyState({ icon, title, description, action }: EmptyStateProps) {
	return (
		<div
			className="flex flex-col items-center justify-center rounded-[10px] border border-dashed px-6 py-12 text-center"
			style={{
				borderColor: "var(--border-strong)",
				backgroundColor: "var(--bg-surface)",
			}}
		>
			<div
				className="mb-3 flex h-10 w-10 items-center justify-center rounded-full"
				style={{ backgroundColor: "var(--bg-surface-active)", color: "var(--ink-secondary)" }}
			>
				{icon}
			</div>
			<h3 className="text-[15px] font-medium" style={{ color: "var(--ink-primary)" }}>
				{title}
			</h3>
			{description && (
				<p className="mt-1 max-w-sm text-[13.5px]" style={{ color: "var(--ink-secondary)" }}>
					{description}
				</p>
			)}
			{action && <div className="mt-4">{action}</div>}
		</div>
	);
}
