import { Streamdown } from "streamdown";

export interface ChatMarkdownProps {
	content: string;
	isStreaming?: boolean;
}

export function ChatMarkdown({ content, isStreaming = false }: ChatMarkdownProps) {
	return (
		<div
			className="ae-markdown min-w-0 break-words text-[14.5px] leading-[1.6] tracking-[-0.006em]"
			style={{ color: "var(--ink-primary)" }}
		>
			<Streamdown
				className="space-y-2.5"
				mode={isStreaming ? "streaming" : "static"}
				isAnimating={isStreaming}
				animated={isStreaming}
			>
				{content}
			</Streamdown>
		</div>
	);
}
