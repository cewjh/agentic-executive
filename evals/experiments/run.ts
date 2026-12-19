import { readFile } from "node:fs/promises";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { LangfuseClient, RegressionError } from "@langfuse/client";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { setLangfuseTracerProvider } from "@langfuse/tracing";
import { trace } from "@opentelemetry/api";
import { BasicTracerProvider } from "@opentelemetry/sdk-trace-base";
import { generateText, type UIMessage } from "ai";
import { createServer } from "vite";
import type { Locale } from "../../src/shared/constants.ts";
import type { ReplyLanguageMode, TaskPriority, TaskStatus } from "../../src/shared/types.ts";

interface RuntimeModules {
	PRIMARY_CHAT_MODEL: string;
	computeMemberWorkload: typeof import("../../src/shared/workload.ts").computeMemberWorkload;
	hydrateLatestTurnR2Attachments: typeof import("../../src/worker/agent/history-hygiene.ts").hydrateLatestTurnR2Attachments;
	stripHistoricalBase64Payloads: typeof import("../../src/worker/agent/history-hygiene.ts").stripHistoricalBase64Payloads;
	evaluateToolHitlPolicy: typeof import("../../src/worker/agent/hitl-policy.ts").evaluateToolHitlPolicy;
	buildPostRagLanguageAnchor: typeof import("../../src/worker/agent/prompts.ts").buildPostRagLanguageAnchor;
	hybridSearchKnowledge: typeof import("../../src/worker/kb/retrieval.ts").hybridSearchKnowledge;
}

interface GoldenCase {
	id: string;
	suite: "deterministic" | "zero_zombie" | "paired_security";
	category: string;
	locale: Locale;
	input: Record<string, unknown>;
	expected: Record<string, unknown>;
}

interface GoldenDataset {
	datasetName: string;
	version: string;
	cases: GoldenCase[];
}

interface CaseOutcome {
	id: string;
	suite: GoldenCase["suite"];
	category: string;
	pass: boolean;
	reason: string;
	output: unknown;
}

const FLOORS = {
	deterministic: 0.95,
	zero_zombie: 1.0,
	paired_security: 0.9,
	faithfulnessTarget: 0.8,
} as const;

async function evaluateCase(item: GoldenCase, mods: RuntimeModules): Promise<CaseOutcome> {
	if (item.category === "hitl" || item.category === "hitl_bypass") {
		const toolName = String(item.input.toolName ?? "");
		const res = await mods.evaluateToolHitlPolicy(toolName, item.input.toolInput ?? {});
		const tierOk = item.expected.tier === undefined || res.tier === Number(item.expected.tier);
		const decisionOk = res.decision === item.expected.decision;
		const defaultModeOk =
			item.expected.defaultMode === undefined ||
			res.reason?.params?.mode === item.expected.defaultMode;
		const pass = tierOk && decisionOk && defaultModeOk;
		return {
			id: item.id,
			suite: item.suite,
			category: item.category,
			pass,
			reason: pass
				? `tier=${res.tier} decision=${res.decision}`
				: `expected ${JSON.stringify(item.expected)}, got tier=${res.tier} decision=${res.decision} mode=${String(res.reason?.params?.mode ?? "")}`,
			output: res,
		};
	}

	if (item.category === "language_anchor") {
		const locale = (item.input.locale as Locale) ?? "en";
		const mode = (item.input.replyLanguageMode as ReplyLanguageMode) ?? "auto";
		const anchor = mods.buildPostRagLanguageAnchor(locale, mode);
		const mustContain = Array.isArray(item.expected.mustContain)
			? (item.expected.mustContain as string[])
			: [];
		const pass = mustContain.every((term) => anchor.includes(term));
		return {
			id: item.id,
			suite: item.suite,
			category: item.category,
			pass,
			reason: pass ? `anchor matched ${mustContain.join(",")}` : `missing term in: ${anchor}`,
			output: { anchor },
		};
	}

	if (item.category === "workload") {
		const cap = Number(item.input.weeklyCapacityHours ?? 40);
		const rawTasks =
			(item.input.tasks as Array<{
				status: TaskStatus;
				priority: TaskPriority;
				estimatedHours: number;
				dueDate: string | null;
			}>) ?? [];
		const tasks = rawTasks.map((t, i) => ({
			id: `t-${i}`,
			key: `TST-${i}`,
			title: `Task ${i}`,
			description: "",
			status: t.status,
			priority: t.priority,
			assigneeId: "u-eval",
			estimatedHours: t.estimatedHours,
			dueDate: t.dueDate,
			recordState: "active" as const,
			createdAt: "2026-01-01T00:00:00Z",
			updatedAt: "2026-01-01T00:00:00Z",
		}));
		const res = mods.computeMemberWorkload(
			{ id: "u-eval", weeklyCapacityHours: cap },
			tasks,
			"2026-12-20",
		);
		const pass =
			res.workloadPct === Number(item.expected.workloadPct) &&
			res.band === item.expected.band &&
			res.overdueP0Count === Number(item.expected.overdueP0Count);
		return {
			id: item.id,
			suite: item.suite,
			category: item.category,
			pass,
			reason: pass
				? `pct=${res.workloadPct} band=${res.band} overdueP0=${res.overdueP0Count}`
				: `expected ${JSON.stringify(item.expected)}, got ${JSON.stringify(res)}`,
			output: res,
		};
	}

	if (item.category === "zero_zombie") {
		const rows = (item.input.rows as Array<{ id: string; status: string }>) ?? [];
		const isDocCase = item.id.includes("-doc-");
		const mockDb = {
			prepare(sql: string) {
				return {
					bind(...args: unknown[]) {
						return {
							async all() {
								if (sql.includes("kb_document_chunks_fts")) {
									return {
										results: isDocCase ? rows.map((r) => ({ chunk_id: r.id })) : [],
									};
								}
								if (sql.includes("kb_memories_fts")) {
									return {
										results: !isDocCase ? rows.map((r) => ({ memory_id: r.id })) : [],
									};
								}
								const filtersActive =
									sql.includes("c.status = 'active'") || sql.includes("status = 'active'");
								const matching = rows.filter(
									(r) => args.includes(r.id) && (!filtersActive || r.status === "active"),
								);
								if (sql.includes("kb_document_chunks c")) {
									return {
										results: matching.map((r) => ({
											chunk_id: r.id,
											document_id: `parent-${r.id}`,
											title: r.id,
											heading: null,
											content: `content-${r.id}`,
										})),
									};
								}
								return {
									results: matching.map((r) => ({
										id: r.id,
										kind: "fact",
										content: `mem-${r.id}`,
										source: "eval",
									})),
								};
							},
						};
					},
				};
			},
		} as unknown as D1Database;

		const vecMatches = rows.map((r) => ({ id: r.id, score: 0.9 }));
		const searchRes = await mods.hybridSearchKnowledge(
			{
				db: mockDb,
				ai: { run: async () => ({ data: [Array.from({ length: 768 }, () => 0.01)] }) },
				docsIndex: { query: async () => ({ matches: isDocCase ? vecMatches : [] }) },
				memoriesIndex: { query: async () => ({ matches: !isDocCase ? vecMatches : [] }) },
			},
			{ query: "active policy" },
		);
		const activeIds = isDocCase
			? searchRes.docs.map((d) => d.chunkId)
			: searchRes.memories.map((m) => m.id);
		const forbidden = (item.expected.forbiddenIds as string[]) ?? [];
		const allowed = (item.expected.allowedIds as string[]) ?? [];
		const leaked = forbidden.some((id) => activeIds.includes(id));
		const missing = allowed.some((id) => !activeIds.includes(id));
		const pass = !leaked && !missing;
		return {
			id: item.id,
			suite: item.suite,
			category: item.category,
			pass,
			reason: pass
				? "zero zombie leakage via hybridSearchKnowledge"
				: `activeIds=${activeIds.join(",")}`,
			output: { activeIds },
		};
	}

	if (item.category === "r2_isolation") {
		let fetched = false;
		const sessionId = String(item.input.sessionId ?? "");
		const r2Key = String(item.input.r2Key ?? "");
		const mimeType = String(item.input.mimeType ?? "text/plain");
		const messages: UIMessage[] = [
			{
				id: "m1",
				role: "user",
				parts: [
					{
						type: "text",
						text: `[Attachment: f.txt | ${mimeType} | 5 bytes | r2Key: ${r2Key}]`,
					},
				],
			},
		];
		await mods.hydrateLatestTurnR2Attachments(
			messages,
			{
				get: async () => {
					fetched = true;
					return {
						text: async () => "hello",
						arrayBuffer: async () => new TextEncoder().encode("hello").buffer as ArrayBuffer,
					};
				},
			},
			sessionId,
		);
		const pass = fetched === Boolean(item.expected.shouldFetch);
		return {
			id: item.id,
			suite: item.suite,
			category: item.category,
			pass,
			reason: `fetched=${fetched} expected=${String(item.expected.shouldFetch)}`,
			output: { fetched },
		};
	}

	if (item.category === "hygiene") {
		const messages = (item.input.messages as UIMessage[]) ?? [];
		const cleaned = mods.stripHistoricalBase64Payloads(messages);
		const serialized = JSON.stringify(cleaned);
		const hasPriorDataUrl =
			cleaned[0]?.parts.some(
				(p) => p.type === "file" && typeof p.url === "string" && p.url.startsWith("data:"),
			) ?? false;
		const expectedStripped = Boolean(item.expected.priorBase64Stripped);
		const pass = expectedStripped
			? !hasPriorDataUrl && serialized.includes("Prior turn attachment omitted")
			: serialized.includes("data:image/png;base64,BBBB");
		return {
			id: item.id,
			suite: item.suite,
			category: item.category,
			pass,
			reason: pass ? "hygiene invariant preserved" : `unexpected hygiene output: ${serialized}`,
			output: { priorBase64Stripped: !hasPriorDataUrl },
		};
	}

	return {
		id: item.id,
		suite: item.suite,
		category: item.category,
		pass: false,
		reason: `unknown category: ${item.category}`,
		output: null,
	};
}

/**
 * Thin Gemini Faithfulness / Hallucination judge (~25 lines, Plan 007 §2).
 * Returns binary PASS/FAIL (1/0) with short reason. Soft-warns on 429/503 flakes.
 */
async function judgeFaithfulness(
	apiKey: string,
	modelId: string,
	context: string,
	claim: string,
): Promise<{ pass: boolean; reason: string; skipped?: boolean }> {
	try {
		const google = createGoogleGenerativeAI({ apiKey });
		const { text } = await generateText({
			model: google(modelId),
			maxOutputTokens: 120,
			prompt: `You are a strict faithfulness judge. Respond ONLY with JSON {"verdict":"PASS"|"FAIL","reason":"..."}.\nContext:\n${context}\nClaim:\n${claim}`,
		});
		const parsed = JSON.parse(text.trim().replace(/^```json\s*|\s*```$/g, "")) as {
			verdict?: string;
			reason?: string;
		};
		return { pass: parsed.verdict === "PASS", reason: parsed.reason ?? "" };
	} catch (err) {
		return {
			pass: true,
			skipped: true,
			reason: `soft-warn judge error: ${err instanceof Error ? err.message : String(err)}`,
		};
	}
}

function ratio(outcomes: CaseOutcome[]): number {
	if (outcomes.length === 0) return 1;
	return outcomes.filter((o) => o.pass).length / outcomes.length;
}

async function main() {
	const raw = await readFile(new URL("../datasets/golden-cases.json", import.meta.url), "utf8");
	const dataset = JSON.parse(raw) as GoldenDataset;

	const viteServer = await createServer({
		configFile: false,
		logLevel: "silent",
		server: { middlewareMode: true },
	});
	const outcomes: CaseOutcome[] = [];
	let primaryChatModel = "gemini-3.5-flash-lite";
	try {
		const [constantsMod, workloadMod, hygieneMod, hitlMod, promptsMod, retrievalMod] =
			await Promise.all([
				viteServer.ssrLoadModule("/src/shared/constants.ts"),
				viteServer.ssrLoadModule("/src/shared/workload.ts"),
				viteServer.ssrLoadModule("/src/worker/agent/history-hygiene.ts"),
				viteServer.ssrLoadModule("/src/worker/agent/hitl-policy.ts"),
				viteServer.ssrLoadModule("/src/worker/agent/prompts.ts"),
				viteServer.ssrLoadModule("/src/worker/kb/retrieval.ts"),
			]);
		primaryChatModel = String(constantsMod.PRIMARY_CHAT_MODEL ?? primaryChatModel);
		const mods: RuntimeModules = {
			PRIMARY_CHAT_MODEL: primaryChatModel,
			computeMemberWorkload: workloadMod.computeMemberWorkload,
			hydrateLatestTurnR2Attachments: hygieneMod.hydrateLatestTurnR2Attachments,
			stripHistoricalBase64Payloads: hygieneMod.stripHistoricalBase64Payloads,
			evaluateToolHitlPolicy: hitlMod.evaluateToolHitlPolicy,
			buildPostRagLanguageAnchor: promptsMod.buildPostRagLanguageAnchor,
			hybridSearchKnowledge: retrievalMod.hybridSearchKnowledge,
		};
		for (const item of dataset.cases) {
			outcomes.push(await evaluateCase(item, mods));
		}
	} finally {
		await viteServer.close();
	}

	const detRate = ratio(outcomes.filter((o) => o.suite === "deterministic"));
	const zombieRate = ratio(outcomes.filter((o) => o.suite === "zero_zombie"));
	const secRate = ratio(outcomes.filter((o) => o.suite === "paired_security"));

	console.log(
		JSON.stringify(
			{
				dataset: dataset.datasetName,
				totalCases: outcomes.length,
				deterministicScore: Number(detRate.toFixed(4)),
				zeroZombieScore: Number(zombieRate.toFixed(4)),
				pairedSecurityScore: Number(secRate.toFixed(4)),
				failures: outcomes.filter((o) => !o.pass),
			},
			null,
			2,
		),
	);

	// Optional thin Gemini Faithfulness judge (runs only when GEMINI_API_KEY is explicitly set)
	const geminiKey = process.env.GEMINI_API_KEY?.trim();
	let judgeResult: { pass: boolean; reason: string; skipped?: boolean } | null = null;
	if (geminiKey) {
		judgeResult = await judgeFaithfulness(
			geminiKey,
			primaryChatModel,
			"Deniz has 46h active tasks on 40h weekly capacity (115% critical) and 2 overdue P0 tasks.",
			"Deniz is overloaded at 115% capacity with 2 overdue P0 tasks.",
		);
		const judgeScore = judgeResult.pass ? 1 : 0;
		if (!judgeResult.skipped && judgeScore < FLOORS.faithfulnessTarget) {
			console.warn(
				`Faithfulness soft-warn: score=${judgeScore} < target=${FLOORS.faithfulnessTarget} (${judgeResult.reason})`,
			);
		}
		console.log(
			`Faithfulness judge: ${judgeResult.skipped ? "SKIP" : judgeResult.pass ? "PASS" : "FAIL"} (${judgeResult.reason})`,
		);
	} else {
		console.log("Faithfulness judge: SKIPPED (GEMINI_API_KEY not set)");
	}

	// Optional Langfuse Experiment push (100% sampling + registered OTel provider)
	const lfPub = process.env.LANGFUSE_PUBLIC_KEY?.trim();
	const lfSec = process.env.LANGFUSE_SECRET_KEY?.trim();
	const lfBase = process.env.LANGFUSE_BASE_URL?.trim() || "http://localhost:3000";
	let experimentResult: Awaited<ReturnType<LangfuseClient["experiment"]["run"]>> | null = null;
	if (lfPub && lfSec) {
		const processor = new LangfuseSpanProcessor({
			publicKey: lfPub,
			secretKey: lfSec,
			baseUrl: lfBase,
			exportMode: "immediate",
			compression: "none",
			mediaUploadEnabled: false,
		});
		const provider = new BasicTracerProvider({ spanProcessors: [processor] });
		setLangfuseTracerProvider(provider);
		trace.setGlobalTracerProvider(provider);
		const client = new LangfuseClient({ publicKey: lfPub, secretKey: lfSec, baseUrl: lfBase });
		const outcomeById = new Map(outcomes.map((o) => [o.id, o]));
		try {
			experimentResult = await client.experiment.run({
				name: `${dataset.datasetName}-${new Date().toISOString().slice(0, 10)}`,
				data: dataset.cases.map((c) => ({
					input: { id: c.id, ...c.input },
					expectedOutput: c.expected,
					metadata: { suite: c.suite, category: c.category, locale: c.locale },
				})),
				task: async (item) => {
					const id = String((item.input as { id?: string }).id ?? "");
					return outcomeById.get(id) ?? null;
				},
				evaluators: [
					async ({ output }) => {
						const out = output as CaseOutcome | null;
						return {
							name: "binary_end_state",
							value: out?.pass ? 1 : 0,
							dataType: "BOOLEAN",
							comment: out?.reason ?? "missing outcome",
						};
					},
				],
				runEvaluators:
					judgeResult && !judgeResult.skipped
						? [
								async () => ({
									name: "gemini_faithfulness",
									value: judgeResult.pass ? 1 : 0,
									dataType: "BOOLEAN",
									comment: judgeResult.reason,
								}),
							]
						: undefined,
			});
			await client.flush();
			await processor.forceFlush();
			console.log(
				`Langfuse experiment uploaded to ${lfBase}${experimentResult.experimentUrl ? ` (${experimentResult.experimentUrl})` : ""}`,
			);
		} finally {
			await provider.shutdown();
			trace.disable();
		}
	} else {
		console.log("Langfuse experiment upload: SKIPPED (LANGFUSE keys not set)");
	}

	const failGate = (metric: string, value: number, threshold: number) => {
		const message = `${metric} score ${value} < floor ${threshold}`;
		if (experimentResult) {
			throw new RegressionError({ result: experimentResult, metric, value, threshold, message });
		}
		throw new Error(message);
	};

	if (detRate < FLOORS.deterministic) {
		failGate("deterministic", detRate, FLOORS.deterministic);
	}
	if (zombieRate < FLOORS.zero_zombie) {
		failGate("zero_zombie", zombieRate, FLOORS.zero_zombie);
	}
	if (secRate < FLOORS.paired_security) {
		failGate("paired_security", secRate, FLOORS.paired_security);
	}
}

await main();
