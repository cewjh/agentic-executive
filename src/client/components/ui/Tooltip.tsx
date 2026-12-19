import type { ReactNode } from "react";

export interface TooltipProps {
	label: string;
	children: ReactNode;
}

export function Tooltip({ label, children }: TooltipProps) {
	return (
		<span className="inline-flex" title={label}>
			{children}
		</span>
	);
}
