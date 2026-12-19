import { useEffect, useState } from "react";
import type { ApiHealth } from "../shared/types";
import * as m from "./paraglide/messages.js";

export function App() {
	const [health, setHealth] = useState<ApiHealth | null>(null);
	const [error, setError] = useState(false);

	useEffect(() => {
		let cancelled = false;
		fetch("/api/health")
			.then(async (res) => {
				if (!res.ok) throw new Error(`HTTP ${res.status}`);
				return (await res.json()) as ApiHealth;
			})
			.then((data) => {
				if (!cancelled) setHealth(data);
			})
			.catch(() => {
				if (!cancelled) setError(true);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const isError = error || (health !== null && !health.ok);
	const statusText = isError ? m.health_error() : health?.ok ? m.health_ok() : m.health_checking();

	return (
		<main className="flex min-h-screen items-center justify-center p-6">
			<section
				className="w-full max-w-md rounded-[10px] border p-6"
				style={{
					backgroundColor: "var(--bg-surface)",
					borderColor: "var(--border-hairline)",
				}}
			>
				<h1 className="text-[20px] font-medium tracking-[-0.02em]">{m.app_name()}</h1>
				<p className="mt-1 text-[14px]" style={{ color: "var(--ink-secondary)" }}>
					{m.app_tagline()}
				</p>
				<div
					className="mt-6 flex items-center justify-between rounded-lg border px-3 py-2 text-[13px]"
					style={{ borderColor: "var(--border-hairline)" }}
				>
					<span className="flex items-center gap-2">
						<span
							aria-hidden="true"
							className="h-2 w-2 rounded-full"
							style={{
								backgroundColor: isError
									? "var(--status-danger)"
									: health?.ok
										? "var(--status-safe)"
										: "var(--accent-primary)",
							}}
						/>
						<span>{statusText}</span>
					</span>
					<span className="font-mono text-[12px]" style={{ color: "var(--ink-secondary)" }}>
						{health ? health.env : "…"}
					</span>
				</div>
			</section>
		</main>
	);
}
