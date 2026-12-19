import { ArrowSquareOut, Globe } from "@phosphor-icons/react";
import { Badge } from "../../../components/ui";
import * as m from "../../../paraglide/messages.js";

export interface WebSourceItem {
	url: string;
	title: string;
	snippet: string;
}

export interface WebSourcesCardProps {
	unavailable: boolean;
	reasonCode?: string;
	sources: readonly WebSourceItem[];
}

function isSafeHttpUrl(url: string): boolean {
	try {
		const parsed = new URL(url);
		return parsed.protocol === "https:" || parsed.protocol === "http:";
	} catch {
		return false;
	}
}

export function WebSourcesCard({ unavailable, reasonCode, sources }: WebSourcesCardProps) {
	if (unavailable) {
		return (
			<div
				className="flex flex-wrap items-center gap-2 rounded-[10px] border px-3.5 py-2.5 text-[13px]"
				style={{
					backgroundColor: "var(--bg-surface)",
					borderColor: "var(--border-hairline)",
					color: "var(--ink-secondary)",
				}}
			>
				<Globe
					size={15}
					weight="regular"
					aria-hidden="true"
					style={{ color: "var(--ink-muted)" }}
				/>
				<span className="min-w-0 flex-1">
					{reasonCode === "missing_api_key"
						? m.chat_card_web_unavailable_key()
						: m.chat_card_web_unavailable_err()}
				</span>
				{reasonCode === "missing_api_key" && (
					<Badge tone="warn">{m.marketplace_status_missing_key()}</Badge>
				)}
			</div>
		);
	}

	if (sources.length === 0) {
		return (
			<div
				className="rounded-[10px] border px-3.5 py-2.5 text-[13px]"
				style={{
					backgroundColor: "var(--bg-surface)",
					borderColor: "var(--border-hairline)",
					color: "var(--ink-muted)",
				}}
			>
				{m.chat_card_web_empty()}
			</div>
		);
	}

	return (
		<section
			className="flex flex-col gap-2 rounded-[10px] border p-3.5"
			style={{
				backgroundColor: "var(--bg-surface)",
				borderColor: "var(--border-hairline)",
			}}
		>
			<h4
				className="flex items-center gap-1.5 text-[12.5px] font-medium"
				style={{ color: "var(--ink-secondary)" }}
			>
				<Globe size={14} weight="regular" aria-hidden="true" />
				{m.chat_card_web_title()}
			</h4>
			<ul className="flex flex-col gap-2">
				{sources.map((src) => {
					const safe = isSafeHttpUrl(src.url);
					return (
						<li key={src.url || src.title} className="flex flex-col gap-0.5 text-[13px]">
							{safe ? (
								<a
									href={src.url}
									target="_blank"
									rel="noopener noreferrer"
									className="inline-flex items-center gap-1 font-medium hover:underline"
									style={{ color: "var(--accent-primary)" }}
								>
									<span className="truncate">{src.title || src.url}</span>
									<ArrowSquareOut size={13} weight="regular" aria-hidden="true" />
								</a>
							) : (
								<span className="font-medium" style={{ color: "var(--ink-primary)" }}>
									{src.title}
								</span>
							)}
							{src.snippet && (
								<p className="line-clamp-2 text-[12.5px]" style={{ color: "var(--ink-secondary)" }}>
									{src.snippet}
								</p>
							)}
						</li>
					);
				})}
			</ul>
		</section>
	);
}
