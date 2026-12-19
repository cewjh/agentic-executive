import { Plus, Trash } from "@phosphor-icons/react";
import { Button } from "../../components/ui";
import * as m from "../../paraglide/messages.js";

export interface ChatThreadMeta {
	id: string;
	title: string;
	hasCustomTitle?: boolean;
	updatedAt: number;
}

export interface ThreadListProps {
	threads: readonly ChatThreadMeta[];
	activeThreadId: string;
	onSelect: (id: string) => void;
	onCreate: () => void;
	onDelete: (id: string) => void;
}

export function ThreadList({
	threads,
	activeThreadId,
	onSelect,
	onCreate,
	onDelete,
}: ThreadListProps) {
	return (
		<nav className="flex flex-wrap items-center gap-1.5" aria-label={m.chat_threads_label()}>
			{threads.map((thread) => {
				const active = thread.id === activeThreadId;
				return (
					<div
						key={thread.id}
						className="inline-flex max-w-[190px] items-center gap-1 rounded-[8px] border px-1 py-0.5 text-[12px]"
						style={{
							backgroundColor: active ? "var(--bg-surface-active)" : "var(--bg-surface)",
							borderColor: active ? "var(--border-strong)" : "var(--border-hairline)",
							color: active ? "var(--ink-primary)" : "var(--ink-secondary)",
						}}
					>
						<button
							type="button"
							aria-current={active ? "true" : undefined}
							onClick={() => onSelect(thread.id)}
							className="min-w-0 cursor-pointer truncate rounded-[6px] px-1.5 py-0.5 text-left font-medium"
						>
							{thread.title}
						</button>
						{threads.length > 1 && (
							<button
								type="button"
								aria-label={m.chat_thread_delete()}
								onClick={() => onDelete(thread.id)}
								className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-[5px] hover:bg-[var(--bg-surface-hover)]"
								style={{ color: "var(--ink-muted)" }}
							>
								<Trash size={12} weight="regular" aria-hidden="true" />
							</button>
						)}
					</div>
				);
			})}
			<Button size="sm" variant="ghost" onClick={onCreate}>
				<Plus size={13} weight="regular" aria-hidden="true" />
				{m.chat_new_thread()}
			</Button>
		</nav>
	);
}
