import { UploadSimple } from "@phosphor-icons/react";
import { useId, useRef, useState } from "react";
import { MAX_WORKSPACE_KB_DOCS } from "../../../shared/constants";
import { Button } from "../../components/ui";
import { ApiError } from "../../lib/api";
import * as m from "../../paraglide/messages.js";

export interface UploadDropzoneProps {
	docCount?: number;
	maxDocs?: number;
	onUpload: (file: File) => Promise<void>;
}

function mapUploadError(err: unknown, maxDocs: number): string {
	if (err instanceof ApiError) {
		if (err.code === "KB_UNSUPPORTED_FORMAT") return m.kb_error_unsupported();
		if (err.code === "KB_FILE_TOO_LARGE") return m.kb_error_too_large();
		if (err.code === "KB_EMPTY_FILE") return m.kb_error_empty();
		if (err.code === "RATE_LIMITED") {
			return m.error_rate_limited({ seconds: err.retryAfterSec ?? 10 });
		}
		if (err.code === "DAILY_UPLOAD_QUOTA_EXCEEDED") return m.kb_upload_daily_limit();
		if (err.code === "WORKSPACE_DOC_LIMIT_REACHED") {
			return m.kb_doc_limit_reached({ limit: maxDocs });
		}
		if (err.code === "DEMO_CAPACITY_REACHED") return m.error_demo_capacity();
	}
	return m.kb_error_generic();
}

export function UploadDropzone({
	docCount = 0,
	maxDocs = MAX_WORKSPACE_KB_DOCS,
	onUpload,
}: UploadDropzoneProps) {
	const inputId = useId();
	const inputRef = useRef<HTMLInputElement>(null);
	const [dragging, setDragging] = useState(false);
	const [uploading, setUploading] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const limitReached = docCount >= maxDocs;
	const disabled = uploading || limitReached;

	const handleFile = async (file: File | undefined) => {
		if (!file || disabled) return;
		setError(null);
		setUploading(true);
		try {
			await onUpload(file);
		} catch (err) {
			setError(mapUploadError(err, maxDocs));
		} finally {
			setUploading(false);
			if (inputRef.current) inputRef.current.value = "";
		}
	};

	return (
		<section
			aria-label={m.kb_upload_title()}
			aria-disabled={limitReached || undefined}
			onDragOver={(e) => {
				e.preventDefault();
				if (!limitReached) setDragging(true);
			}}
			onDragLeave={() => setDragging(false)}
			onDrop={(e) => {
				e.preventDefault();
				setDragging(false);
				if (!limitReached) {
					void handleFile(e.dataTransfer.files[0]);
				}
			}}
			className="flex flex-col items-center justify-center gap-2.5 rounded-[10px] border border-dashed px-5 py-7 text-center transition-[border-color,background-color] duration-150"
			style={{
				backgroundColor: dragging ? "var(--accent-primary-soft)" : "var(--bg-surface)",
				borderColor: dragging ? "var(--accent-primary)" : "var(--border-strong)",
				opacity: limitReached ? 0.78 : 1,
			}}
		>
			<div
				className="flex h-10 w-10 items-center justify-center rounded-full"
				style={{ backgroundColor: "var(--bg-surface-active)", color: "var(--accent-primary)" }}
			>
				<UploadSimple size={18} weight="regular" aria-hidden="true" />
			</div>
			<div>
				<p className="text-[14px] font-medium" style={{ color: "var(--ink-primary)" }}>
					{uploading ? m.kb_uploading() : m.kb_upload_title()}
				</p>
				<p className="mt-1 max-w-lg text-[12.5px]" style={{ color: "var(--ink-secondary)" }}>
					{m.kb_upload_hint()}
				</p>
				<p
					className="mt-1 font-mono text-[12px] tabular-nums"
					style={{ color: limitReached ? "var(--status-warn)" : "var(--ink-muted)" }}
				>
					{m.kb_doc_quota_hint({ used: docCount, limit: maxDocs })}
				</p>
			</div>
			<input
				id={inputId}
				ref={inputRef}
				type="file"
				aria-label={m.kb_upload_button()}
				className="sr-only"
				onChange={(e) => void handleFile(e.target.files?.[0])}
				disabled={disabled}
			/>
			<Button
				variant="secondary"
				size="sm"
				disabled={disabled}
				onClick={() => inputRef.current?.click()}
			>
				{m.kb_upload_button()}
			</Button>
			{limitReached && (
				<p role="status" className="text-[12px]" style={{ color: "var(--status-warn)" }}>
					{m.kb_doc_limit_reached({ limit: maxDocs })}
				</p>
			)}
			{error && (
				<p role="alert" className="text-[12.5px]" style={{ color: "var(--status-danger)" }}>
					{error}
				</p>
			)}
		</section>
	);
}
