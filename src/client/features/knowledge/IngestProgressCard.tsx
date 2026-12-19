import { CheckCircle, CircleNotch, WarningCircle } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import type { KbIngestEvent } from "../../../shared/types";
import { Badge } from "../../components/ui";
import * as m from "../../paraglide/messages.js";

export interface IngestProgressCardProps {
	workflowId: string;
	filename: string;
	onComplete: () => void;
}

const STEPS: ReadonlyArray<"extract" | "chunk" | "embed" | "finalize"> = [
	"extract",
	"chunk",
	"embed",
	"finalize",
];

function stepLabel(step: "extract" | "chunk" | "embed" | "finalize"): string {
	switch (step) {
		case "extract":
			return m.kb_ingest_step_extract();
		case "chunk":
			return m.kb_ingest_step_chunk();
		case "embed":
			return m.kb_ingest_step_embed();
		case "finalize":
			return m.kb_ingest_step_finalize();
	}
}

export function IngestProgressCard({ workflowId, filename, onComplete }: IngestProgressCardProps) {
	const [activeStep, setActiveStep] = useState<KbIngestEvent["step"]>("extract");
	const [completedSteps, setCompletedSteps] = useState<Set<string>>(() => new Set());
	const [terminal, setTerminal] = useState<"running" | "done" | "error">("running");
	const [errorCode, setErrorCode] = useState<string | null>(null);
	const onCompleteRef = useRef(onComplete);
	onCompleteRef.current = onComplete;

	useEffect(() => {
		const url = `/api/kb/ingest/${encodeURIComponent(workflowId)}/events`;
		const source = new EventSource(url);
		let errorCount = 0;
		let closed = false;

		const handleEvent = (ev: MessageEvent) => {
			errorCount = 0;
			try {
				const data = JSON.parse(String(ev.data)) as KbIngestEvent;
				if (data.step && data.type === "step_started") {
					setActiveStep(data.step);
				} else if (data.step && data.type === "step_completed") {
					setCompletedSteps((prev) => {
						const next = new Set(prev);
						next.add(data.step as string);
						return next;
					});
				} else if (data.type === "step_errored") {
					if (data.step) setActiveStep(data.step);
				} else if (data.type === "workflow_completed") {
					setCompletedSteps(new Set(STEPS));
					setTerminal("done");
					closed = true;
					source.close();
					onCompleteRef.current();
				} else if (data.type === "workflow_errored" || data.type === "workflow_terminated") {
					setTerminal("error");
					setErrorCode(data.errorCode ?? "KB_INGEST_FAILED");
					closed = true;
					source.close();
					onCompleteRef.current();
				}
			} catch {
				// ignore malformed frame
			}
		};

		for (const type of [
			"step_started",
			"step_completed",
			"step_errored",
			"workflow_completed",
			"workflow_errored",
			"workflow_terminated",
		]) {
			source.addEventListener(type, handleEvent);
		}
		source.onerror = () => {
			if (closed) return;
			errorCount += 1;
			if (errorCount >= 3) {
				closed = true;
				source.close();
				setTerminal("error");
				setErrorCode("KB_STREAM_UNAVAILABLE");
				onCompleteRef.current();
			}
		};

		return () => {
			closed = true;
			source.close();
		};
	}, [workflowId]);

	return (
		<div
			aria-live="polite"
			className="flex flex-col gap-3 rounded-[10px] border p-4"
			style={{
				backgroundColor: "var(--bg-surface)",
				borderColor: "var(--border-hairline)",
			}}
		>
			<div className="flex items-center justify-between gap-2">
				<div className="flex min-w-0 items-center gap-2">
					{terminal === "done" ? (
						<CheckCircle
							size={16}
							weight="regular"
							aria-hidden="true"
							style={{ color: "var(--status-safe)", flexShrink: 0 }}
						/>
					) : terminal === "error" ? (
						<WarningCircle
							size={16}
							weight="regular"
							aria-hidden="true"
							style={{ color: "var(--status-danger)", flexShrink: 0 }}
						/>
					) : (
						<CircleNotch
							size={16}
							weight="regular"
							aria-hidden="true"
							className="animate-spin"
							style={{ color: "var(--accent-primary)", flexShrink: 0 }}
						/>
					)}
					<span
						className="truncate text-[13.5px] font-medium"
						style={{ color: "var(--ink-primary)" }}
					>
						{m.kb_ingest_title({ filename })}
					</span>
				</div>
				<Badge tone={terminal === "done" ? "safe" : terminal === "error" ? "danger" : "accent"}>
					{terminal === "done"
						? m.kb_doc_status_active()
						: terminal === "error"
							? m.kb_doc_status_failed()
							: m.kb_doc_status_indexing()}
				</Badge>
			</div>

			<div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
				{STEPS.map((step) => {
					const done = completedSteps.has(step);
					const current = terminal === "running" && activeStep === step && !done;
					return (
						<div
							key={step}
							className="flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1.5 text-[12px]"
							style={{
								backgroundColor: done
									? "var(--status-safe-soft)"
									: current
										? "var(--accent-primary-soft)"
										: "var(--bg-canvas)",
								borderColor: "var(--border-hairline)",
								color: done
									? "var(--status-safe)"
									: current
										? "var(--accent-primary)"
										: "var(--ink-muted)",
							}}
						>
							<span className="truncate">{stepLabel(step)}</span>
						</div>
					);
				})}
			</div>

			{terminal === "done" && (
				<p className="text-[12.5px]" style={{ color: "var(--status-safe)" }}>
					{m.kb_ingest_done()}
				</p>
			)}
			{terminal === "error" && (
				<p className="text-[12.5px]" style={{ color: "var(--status-danger)" }}>
					{m.kb_ingest_failed({ code: errorCode ?? "KB_INGEST_FAILED" })}
				</p>
			)}
		</div>
	);
}
