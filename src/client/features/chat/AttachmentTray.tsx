import { CircleNotch, FileText, X } from "@phosphor-icons/react";
import type { ChatAttachmentRef } from "../../../shared/types";
import * as m from "../../paraglide/messages.js";

export interface DraftAttachment {
	tempId: string;
	filename: string;
	status: "uploading" | "ready";
	ref?: ChatAttachmentRef;
}

export interface AttachmentTrayProps {
	attachments: readonly DraftAttachment[];
	onRemove: (tempId: string) => void;
}

export function AttachmentTray({ attachments, onRemove }: AttachmentTrayProps) {
	if (attachments.length === 0) return null;

	return (
		<div className="flex flex-wrap gap-1.5 px-3 pt-2.5">
			{attachments.map((att) => (
				<span
					key={att.tempId}
					className="inline-flex max-w-[220px] items-center gap-1.5 rounded-[6px] border px-2 py-1 text-[12px]"
					style={{
						backgroundColor: "var(--bg-canvas)",
						borderColor: "var(--border-hairline)",
						color: "var(--ink-primary)",
					}}
				>
					{att.status === "uploading" ? (
						<CircleNotch
							size={13}
							weight="regular"
							aria-hidden="true"
							className="animate-spin"
							style={{ color: "var(--accent-primary)", flexShrink: 0 }}
						/>
					) : (
						<FileText
							size={13}
							weight="regular"
							aria-hidden="true"
							style={{ color: "var(--ink-secondary)", flexShrink: 0 }}
						/>
					)}
					<span className="truncate">
						{att.status === "uploading"
							? `${att.filename} · ${m.chat_att_uploading()}`
							: att.filename}
					</span>
					<button
						type="button"
						aria-label={m.chat_att_remove({ name: att.filename })}
						onClick={() => onRemove(att.tempId)}
						className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-[var(--bg-surface-active)]"
						style={{ color: "var(--ink-muted)" }}
					>
						<X size={11} weight="regular" aria-hidden="true" />
					</button>
				</span>
			))}
		</div>
	);
}
