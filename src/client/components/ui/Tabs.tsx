import type { ReactNode } from "react";

export interface TabItem<T extends string> {
	id: T;
	label: string;
	count?: number;
	icon?: ReactNode;
}

export interface TabsProps<T extends string> {
	items: readonly TabItem<T>[];
	value: T;
	onChange: (next: T) => void;
	ariaLabel: string;
}

export function Tabs<T extends string>({ items, value, onChange, ariaLabel }: TabsProps<T>) {
	return (
		<div
			role="tablist"
			aria-label={ariaLabel}
			className="inline-flex items-center gap-1 rounded-[8px] border p-1"
			style={{
				backgroundColor: "var(--bg-rail)",
				borderColor: "var(--border-hairline)",
			}}
		>
			{items.map((item) => {
				const active = item.id === value;
				return (
					<button
						key={item.id}
						role="tab"
						type="button"
						aria-selected={active}
						onClick={() => onChange(item.id)}
						className="inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[6px] px-3 text-[13px] font-medium transition-[background-color,color] duration-150 ease-out hover:text-[var(--ink-primary)]"
						style={{
							backgroundColor: active ? "var(--bg-surface)" : "transparent",
							color: active ? "var(--ink-primary)" : "var(--ink-secondary)",
							border: active ? "1px solid var(--border-hairline)" : "1px solid transparent",
						}}
					>
						{item.icon}
						<span>{item.label}</span>
						{typeof item.count === "number" && (
							<span
								className="font-mono text-[12px] tabular-nums"
								style={{ color: "var(--ink-muted)" }}
							>
								{item.count}
							</span>
						)}
					</button>
				);
			})}
		</div>
	);
}
