import type { ButtonHTMLAttributes, ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
	variant?: ButtonVariant;
	size?: ButtonSize;
	children: ReactNode;
}

const sizeClasses: Record<ButtonSize, string> = {
	sm: "h-8 px-2.5 text-[12px] gap-1.5 rounded-[6px]",
	md: "h-9 px-3.5 text-[13.5px] gap-2 rounded-[8px]",
};

export function Button({
	variant = "secondary",
	size = "md",
	type = "button",
	className = "",
	style,
	disabled,
	...props
}: ButtonProps) {
	const baseClass =
		"inline-flex items-center justify-center whitespace-nowrap font-medium leading-none select-none cursor-pointer transition-[background-color,border-color,color,opacity] duration-150 ease-out active:opacity-85 disabled:opacity-50 disabled:cursor-not-allowed";

	const variantStyle =
		variant === "primary"
			? {
					backgroundColor: "var(--btn-primary-bg)",
					color: "var(--btn-primary-ink)",
					border: "1px solid transparent",
				}
			: variant === "danger"
				? {
						backgroundColor: "var(--status-danger-soft)",
						color: "var(--status-danger)",
						border: "1px solid color-mix(in oklch, var(--status-danger) 35%, transparent)",
					}
				: variant === "ghost"
					? {
							backgroundColor: "transparent",
							color: "var(--ink-secondary)",
							border: "1px solid transparent",
						}
					: {
							backgroundColor: "var(--bg-surface)",
							color: "var(--ink-primary)",
							border: "1px solid var(--border-strong)",
						};

	const hoverClass =
		variant === "primary"
			? "hover:brightness-95"
			: variant === "danger"
				? "hover:brightness-95"
				: variant === "ghost"
					? "hover:bg-[var(--bg-surface-active)] hover:text-[var(--ink-primary)]"
					: "hover:bg-[var(--bg-surface-hover)]";

	return (
		<button
			type={type}
			disabled={disabled}
			className={`${baseClass} ${sizeClasses[size]} ${hoverClass} ${className}`}
			style={{ ...variantStyle, ...style }}
			{...props}
		/>
	);
}
