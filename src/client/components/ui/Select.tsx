import type { ReactNode, SelectHTMLAttributes } from "react";

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
	label?: string;
	children: ReactNode;
}

export function Select({ label, id, className = "", children, ...props }: SelectProps) {
	const selectEl = (
		<select
			id={id}
			className={`h-9 w-full min-w-0 rounded-[8px] border px-2.5 text-[13.5px] transition-[border-color,background-color] duration-150 ease-out disabled:cursor-not-allowed disabled:opacity-55 ${className}`}
			style={{
				backgroundColor: "var(--bg-surface)",
				color: "var(--ink-primary)",
				borderColor: "var(--border-strong)",
			}}
			{...props}
		>
			{children}
		</select>
	);

	if (!label) return selectEl;
	return (
		<div className="flex flex-col gap-1.5">
			<label
				htmlFor={id}
				className="text-[12px] font-medium"
				style={{ color: "var(--ink-secondary)" }}
			>
				{label}
			</label>
			{selectEl}
		</div>
	);
}
