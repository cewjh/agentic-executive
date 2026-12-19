import type { InputHTMLAttributes, TextareaHTMLAttributes } from "react";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
	label?: string;
	error?: string;
}

export function Input({ label, error, id, className = "", ...props }: InputProps) {
	const inputEl = (
		<input
			id={id}
			className={`h-9 w-full min-w-0 rounded-[8px] border px-3 text-[13.5px] transition-[border-color,background-color] duration-150 ease-out placeholder:text-[var(--ink-muted)] disabled:cursor-not-allowed disabled:opacity-55 ${className}`}
			style={{
				backgroundColor: "var(--bg-surface)",
				color: "var(--ink-primary)",
				borderColor: error ? "var(--status-danger)" : "var(--border-strong)",
			}}
			{...props}
		/>
	);

	if (!label && !error) return inputEl;
	return (
		<div className="flex flex-col gap-1.5">
			{label && (
				<label
					htmlFor={id}
					className="text-[12px] font-medium"
					style={{ color: "var(--ink-secondary)" }}
				>
					{label}
				</label>
			)}
			{inputEl}
			{error && (
				<p className="text-[12px]" role="alert" style={{ color: "var(--status-danger)" }}>
					{error}
				</p>
			)}
		</div>
	);
}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
	label?: string;
}

export function Textarea({ label, id, className = "", ...props }: TextareaProps) {
	const el = (
		<textarea
			id={id}
			className={`min-h-[76px] w-full min-w-0 resize-y rounded-[8px] border px-3 py-2 text-[13.5px] transition-[border-color,background-color] duration-150 ease-out placeholder:text-[var(--ink-muted)] disabled:cursor-not-allowed disabled:opacity-55 ${className}`}
			style={{
				backgroundColor: "var(--bg-surface)",
				color: "var(--ink-primary)",
				borderColor: "var(--border-strong)",
			}}
			{...props}
		/>
	);
	if (!label) return el;
	return (
		<div className="flex flex-col gap-1.5">
			<label
				htmlFor={id}
				className="text-[12px] font-medium"
				style={{ color: "var(--ink-secondary)" }}
			>
				{label}
			</label>
			{el}
		</div>
	);
}
