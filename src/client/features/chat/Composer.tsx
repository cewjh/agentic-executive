import { Paperclip, PaperPlaneRight, ShieldCheck, Stop } from "@phosphor-icons/react";
import { type DragEvent, type KeyboardEvent, type RefObject, useRef, useState } from "react";
import { MAX_CHAT_MESSAGE_CHARS } from "../../../shared/constants";
import type { PrivacyMode, ReplyLanguageMode, WorkspaceQuota } from "../../../shared/types";
import { Button } from "../../components/ui";
import * as m from "../../paraglide/messages.js";
import { AttachmentTray, type DraftAttachment } from "./AttachmentTray";

export interface ComposerProps {
	value: string;
	onChange: (next: string) => void;
	onSend: () => void;
	onStop: () => void;
	isBusy: boolean;
	attachments: readonly DraftAttachment[];
	onAddFiles: (files: FileList | File[]) => void;
	onRemoveAttachment: (tempId: string) => void;
	replyLanguageMode: ReplyLanguageMode;
	onReplyLanguageModeChange: (mode: ReplyLanguageMode) => void;
	privacyMode: PrivacyMode;
	onPrivacyModeChange: (mode: PrivacyMode) => void;
	textareaRef: RefObject<HTMLTextAreaElement | null>;
	quota?: WorkspaceQuota;
	maxMessageChars?: number;
	limitLocked?: boolean;
	limitNoticeText?: string | null;
	limitNoticeTone?: "muted" | "warn" | "danger";
}

const ACCEPT = ".png,.jpg,.jpeg,.webp,.pdf,.txt,.md,.docx,.xlsx,.csv,.pptx";

export function Composer({
	value,
	onChange,
	onSend,
	onStop,
	isBusy,
	attachments,
	onAddFiles,
	onRemoveAttachment,
	replyLanguageMode,
	onReplyLanguageModeChange,
	privacyMode,
	onPrivacyModeChange,
	textareaRef,
	quota,
	maxMessageChars,
	limitLocked = false,
	limitNoticeText,
	limitNoticeTone = "warn",
}: ComposerProps) {
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const [dragOver, setDragOver] = useState(false);

	const hasUploading = attachments.some((a) => a.status === "uploading");
	const canSend =
		!isBusy &&
		!limitLocked &&
		!hasUploading &&
		(value.trim().length > 0 || attachments.some((a) => a.ref));

	const quotaColor = quota
		? quota.chatTurnsUsed >= quota.chatTurnsLimit
			? "var(--status-danger)"
			: quota.chatTurnsLimit > 0 && quota.chatTurnsUsed / quota.chatTurnsLimit >= 0.8
				? "var(--status-warn)"
				: "var(--ink-muted)"
		: "var(--ink-muted)";

	const bannerStyle =
		limitNoticeTone === "danger"
			? {
					backgroundColor: "var(--status-danger-soft)",
					borderColor: "color-mix(in oklch, var(--status-danger) 28%, transparent)",
					color: "var(--status-danger)",
				}
			: limitNoticeTone === "muted"
				? {
						backgroundColor: "var(--bg-surface)",
						borderColor: "var(--border-hairline)",
						color: "var(--ink-secondary)",
					}
				: {
						backgroundColor: "var(--status-warn-soft)",
						borderColor: "color-mix(in oklch, var(--status-warn) 28%, transparent)",
						color: "var(--status-warn)",
					};

	const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
		if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
			e.preventDefault();
			if (canSend) onSend();
		}
	};

	const handleDrop = (e: DragEvent<HTMLElement>) => {
		e.preventDefault();
		setDragOver(false);
		if (limitLocked) return;
		if (e.dataTransfer.files.length > 0) {
			onAddFiles(e.dataTransfer.files);
		}
	};

	return (
		<div className="flex flex-col gap-1.5">
			{limitNoticeText && (
				<div
					role="status"
					className="whitespace-normal break-words rounded-[8px] border px-3 py-1.5 text-[12px] font-medium"
					style={bannerStyle}
				>
					{limitNoticeText}
				</div>
			)}

			<section
				aria-label={m.nav_chat()}
				onDragOver={(e) => {
					e.preventDefault();
					setDragOver(true);
				}}
				onDragLeave={(e) => {
					if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
						setDragOver(false);
					}
				}}
				onDrop={handleDrop}
				className="rounded-[12px] border transition-[border-color,background-color] duration-150"
				style={{
					backgroundColor: dragOver ? "var(--bg-surface-hover)" : "var(--bg-surface)",
					borderColor: dragOver ? "var(--accent-primary)" : "var(--border-strong)",
				}}
			>
				<AttachmentTray attachments={attachments} onRemove={onRemoveAttachment} />

				<div className="px-3 pt-2.5 pb-1.5">
					<textarea
						ref={textareaRef}
						aria-label={m.chat_composer_live_placeholder()}
						rows={2}
						maxLength={maxMessageChars ?? MAX_CHAT_MESSAGE_CHARS}
						value={value}
						onChange={(e) => onChange(e.target.value)}
						onKeyDown={handleKeyDown}
						onPaste={(e) => {
							const files = Array.from(e.clipboardData.files);
							if (files.length > 0) {
								e.preventDefault();
								if (limitLocked) return;
								onAddFiles(files);
							}
						}}
						placeholder={dragOver ? m.chat_att_drop_hint() : m.chat_composer_live_placeholder()}
						className="max-h-40 w-full resize-none border-0 bg-transparent text-[14px] leading-relaxed placeholder:text-[var(--ink-muted)]"
						style={{ color: "var(--ink-primary)" }}
					/>
				</div>

				<div
					className="flex flex-wrap items-center justify-between gap-2 border-t px-2.5 py-2"
					style={{ borderColor: "var(--border-hairline)" }}
				>
					<div className="flex flex-wrap items-center gap-1.5">
						<input
							ref={fileInputRef}
							type="file"
							multiple
							accept={ACCEPT}
							className="hidden"
							onChange={(e) => {
								if (e.target.files && e.target.files.length > 0) {
									onAddFiles(e.target.files);
									e.target.value = "";
								}
							}}
						/>
						<button
							type="button"
							aria-label={m.chat_attach_file()}
							title={m.chat_attach_file()}
							disabled={limitLocked}
							onClick={() => fileInputRef.current?.click()}
							className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[6px] transition-[background-color,color] duration-150 hover:bg-[var(--bg-surface-active)] disabled:cursor-not-allowed disabled:opacity-50"
							style={{ color: "var(--ink-secondary)" }}
						>
							<Paperclip size={16} weight="regular" aria-hidden="true" />
						</button>

						{/* Reply language selector */}
						<fieldset
							aria-label={m.chat_reply_lang_label()}
							className="inline-flex items-center gap-0.5 rounded-[6px] border p-0.5"
							style={{
								backgroundColor: "var(--bg-canvas)",
								borderColor: "var(--border-hairline)",
							}}
						>
							{(["auto", "always_tr", "always_en"] as const).map((mode) => {
								const active = replyLanguageMode === mode;
								const label =
									mode === "auto"
										? m.chat_reply_lang_auto()
										: mode === "always_tr"
											? m.chat_reply_lang_tr()
											: m.chat_reply_lang_en();
								return (
									<button
										key={mode}
										type="button"
										aria-pressed={active}
										onClick={() => onReplyLanguageModeChange(mode)}
										className="cursor-pointer rounded-[4px] px-2 py-0.5 text-[12px] font-medium transition-[background-color,color] duration-150"
										style={{
											backgroundColor: active ? "var(--bg-surface)" : "transparent",
											color: active ? "var(--ink-primary)" : "var(--ink-muted)",
										}}
									>
										{label}
									</button>
								);
							})}
						</fieldset>

						{/* Privacy / ZDR toggle */}
						<button
							type="button"
							aria-pressed={privacyMode === "zdr"}
							title={m.chat_privacy_zdr_hint()}
							onClick={() => onPrivacyModeChange(privacyMode === "zdr" ? "standard" : "zdr")}
							className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-[6px] border px-2 text-[12px] font-medium transition-[background-color,border-color,color] duration-150"
							style={{
								backgroundColor:
									privacyMode === "zdr" ? "var(--accent-primary-soft)" : "var(--bg-canvas)",
								borderColor:
									privacyMode === "zdr" ? "var(--accent-primary)" : "var(--border-hairline)",
								color: privacyMode === "zdr" ? "var(--accent-primary)" : "var(--ink-muted)",
							}}
						>
							<ShieldCheck size={13} weight="regular" aria-hidden="true" />
							{privacyMode === "zdr" ? m.chat_privacy_zdr() : m.chat_privacy_standard()}
						</button>
					</div>

					<div className="flex items-center gap-2">
						{quota && (
							<output
								aria-label={m.chat_quota_counter_label({
									used: quota.chatTurnsUsed,
									limit: quota.chatTurnsLimit,
								})}
								title={m.chat_quota_counter_label({
									used: quota.chatTurnsUsed,
									limit: quota.chatTurnsLimit,
								})}
								className="font-mono text-[12px] tabular-nums"
								style={{ color: quotaColor }}
							>
								{quota.chatTurnsUsed}/{quota.chatTurnsLimit}
							</output>
						)}
						{isBusy ? (
							<Button size="sm" variant="secondary" onClick={onStop}>
								<Stop size={13} weight="regular" aria-hidden="true" />
								{m.chat_stop()}
							</Button>
						) : (
							<Button size="sm" variant="primary" disabled={!canSend} onClick={onSend}>
								{m.chat_send()}
								<PaperPlaneRight size={13} weight="regular" aria-hidden="true" />
							</Button>
						)}
					</div>
				</div>
			</section>
		</div>
	);
}
