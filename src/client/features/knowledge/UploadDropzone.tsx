import { UploadSimple } from "@phosphor-icons/react";
import { useId, useRef, useState } from "react";
import { Button } from "../../components/ui";
import { ApiError } from "../../lib/api";
import * as m from "../../paraglide/messages.js";

export interface UploadDropzoneProps {
	onUpload: (file: File) => Promise<void>;
}

function mapUploadError(err: unknown): string {
	if (err instanceof ApiError) {
		if (err.code === "KB_UNSUPPORTED_FORMAT") return m.kb_error_unsupported();
		if (err.code === "KB_FILE_TOO_LARGE") return m.kb_error_too_large();
		if (err.code === "KB_EMPTY_FILE") return m.kb_error_empty();
	}
	return m.kb_error_generic();
}

export function UploadDropzone({ onUpload }: UploadDropzoneProps) {
	const inputId = useId();
	const inputRef = useRef<HTMLInputElement>(null);
	const [dragging, setDragging] = useState(false);
	const [uploading, setUploading] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const handleFile = async (file: File | undefined) => {
		if (!file || uploading) return;
		setError(null);
		setUploading(true);
		try {
			await onUpload(file);
		} catch (err) {
			setError(mapUploadError(err));
		} finally {
			setUploading(false);
			if (inputRef.current) inputRef.current.value = "";
		}
	};

	return (
		<section
			aria-label={m.kb_upload_title()}
			onDragOver={(e) => {
				e.preventDefault();
				setDragging(true);
			}}
			onDragLeave={() => setDragging(false)}
			onDrop={(e) => {
				e.preventDefault();
				setDragging(false);
				void handleFile(e.dataTransfer.files[0]);
			}}
			className="flex flex-col items-center justify-center gap-2.5 rounded-[10px] border border-dashed px-5 py-7 text-center transition-[border-color,background-color] duration-150"
			style={{
				backgroundColor: dragging ? "var(--accent-primary-soft)" : "var(--bg-surface)",
				borderColor: dragging ? "var(--accent-primary)" : "var(--border-strong)",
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
			</div>
			<input
				id={inputId}
				ref={inputRef}
				type="file"
				aria-label={m.kb_upload_button()}
				className="sr-only"
				onChange={(e) => void handleFile(e.target.files?.[0])}
				disabled={uploading}
			/>
			<Button
				variant="secondary"
				size="sm"
				disabled={uploading}
				onClick={() => inputRef.current?.click()}
			>
				{m.kb_upload_button()}
			</Button>
			{error && (
				<p role="alert" className="text-[12.5px]" style={{ color: "var(--status-danger)" }}>
					{error}
				</p>
			)}
		</section>
	);
}
