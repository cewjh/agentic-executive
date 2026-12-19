# Plan 007: Langfuse v6 Observability, Golden Evals, Playwright E2E & Final Ship

## 1. Objective & Explicit Non-Goals
- **Goal:** Instrument **Langfuse JS v6** safely on Cloudflare Workers (`BasicTracerProvider` + `exportMode: "immediate"` + `ctx.waitUntil(forceFlush())` + local `langfuse-lite` dev workflow), build the lean pure-TypeScript **Langfuse Experiments** golden suite (`evals/datasets/golden-cases.json` + `evals/experiments/run.ts` using `@langfuse/client@6.2.0` `dataset.runExperiment()` with binary `PASS/FAIL` end-state code graders, 10–15 paired adversarial/benign security cases, and a thin ~25-line Gemini Faithfulness/Hallucination judge), add **5–10 thin Playwright E2E + `@axe-core/playwright` WCAG AA** journeys, pass Final Release Audit, and complete final live Cloudflare deployment verification with real Langfuse trace proof.
- **Non-Goals (Do Not Build in v1 — Post-v1 / Optional):**
  - No `Promptfoo redteam` automated CI scanner ($61–$1,239/run, paid attacker LLMs, over-refusal blindness).
  - No automated Langfuse Online Evaluators on live prod traffic (enable via 1-click Langfuse UI template post-launch once real traffic exists).
  - No Python `uv` / `pytest` / DeepEval sidecar, no `happy-dom` + RTL suite, no `fast-check`, no legacy Langfuse v3, and no OpenTelemetry `NodeSDK`.
  - No per-PR Cloudflare preview environments (single clean prod stack; add static `staging` post-v1 when live users/2nd developer arrive).

## 2. Environment & Locked Decisions
- **Pre-Flight Sync:** Read archived `003`–`006` plans and verify live `workers.dev` URL, `wrangler.jsonc` IDs, AI Gateway ID, and GitHub secret names before executing WPs.
- **Langfuse JS v6 on Cloudflare Workers (Invariant #5):**
  - Packages: `@langfuse/otel@6.2.0`, `@langfuse/tracing@6.2.0`, `@langfuse/client@6.2.0`, `@langfuse/vercel-ai-sdk@6.2.0`, `@opentelemetry/api@^1.9.0`, `@opentelemetry/sdk-trace-base@^2.0.1`.
  - **Required Pattern:** **`BasicTracerProvider`** (NOT `NodeSDK` or `NodeTracerProvider`) + `new LangfuseSpanProcessor({ exportMode: "immediate", compression: "none", publicKey, secretKey, baseUrl })` + `setLangfuseTracerProvider(...)` + `registerTelemetry(new LangfuseVercelAiSdkIntegration())` + **`ctx.waitUntil(processor.forceFlush())`**.
  - End streaming spans inside `onEnd`/`onError` **before** calling `forceFlush()`.
  - Propagate `userId`, `sessionId`, `locale`, `activePlugins` via `propagateAttributes(...)`. Keep smart default span filter enabled (never leak HTTP/D1 infra spans into the 50k/mo Hobby quota).
  - Local dev & smoke tests target **`langfuse-lite`** (`npx -y langfuse-lite serve`, single SQLite file, zero Cloud quota burn).
- **Lean Pure-TS Eval Stack (Single System of Record: Langfuse):**
  - **15–25 error-driven golden scenarios** (TR + EN) graded by **binary `PASS/FAIL` end-state code graders** (D1 state, HITL pause enforcement, zero-zombie retrieval, post-RAG reply-language adherence — NOT brittle exact tool-call sequences).
  - **10–15 hand-crafted paired adversarial + benign look-alike security cases** (indirect PDF/image prompt injection paired with legitimate look-alike requests to prevent over-refusal blindness).
  - **~25-line Gemini Faithfulness / Hallucination judge** (Vercel AI SDK `generateText` returning binary `PASS/FAIL` + reason, pushed to Langfuse) — run manually or on prompt/RAG changes (`npm run eval:experiment`), never blocking unrelated CSS/UI PRs.
  - **100% sampling** required during `dataset.runExperiment()` so items never silently drop. Never send private prod traces to unpaid Gemini Free judge.

## 3. Ruled Out (Do Not Re-Propose)
- **`Promptfoo redteam` automated CI in v1:** High cost ($61–$1,239/run), slow, over-refusal blindness.
- **Automated Langfuse Online Evaluators before live traffic:** Zero signal pre-launch; defer to post-v1 Langfuse UI toggle.
- **OpenTelemetry `NodeSDK` in Workers / legacy `langfuse` v3 / `POST /api/public/ingestion`:** Incompatible or removed Nov 16, 2026.
- **Evalite (archived Nov 9, 2026) / DeepEval Python sidecar / `happy-dom` + RTL:** Deprecated, polyglot friction, or duplicate mocking + CVE baggage.
- **Lowering eval thresholds or skipping failing tests inside a PR:** Strictly forbidden (Invariant #11).

## 4. Strict File Scope
- **Create:**
  - `src/worker/observability/langfuse.ts` (per-request/lazy `BasicTracerProvider`, `LangfuseSpanProcessor`, `flushLangfuse(ctx)`, safe no-op when keys absent)
  - `tests/worker/langfuse-telemetry.worker.test.ts` (asserts spans flush cleanly to mock OTLP endpoint via `ctx.waitUntil` and no-ops safely when unconfigured)
  - `evals/datasets/golden-cases.json` (15–25 TR/EN golden cases + 10–15 paired adversarial/benign security cases)
  - `evals/experiments/run.ts` (pure-TS `@langfuse/client` experiment script: binary code graders + ~25-line Gemini Faithfulness judge + `RegressionError` for deterministic graders)
  - `playwright.config.ts`
  - `tests/e2e/executive.spec.ts` (5–10 thin critical journeys: Light/Dark + `axe-core` WCAG AA, TR/EN zero-reload WS preservation, 0-plugin vs 3-plugin, Workspace CRUD + live Workload/Overdue math, KB SSE upload + soft-delete undo + conflict card, HITL Tier 1–3 cards & immutable receipts)
  - `.github/workflows/evals.yml` (`workflow_dispatch` + conditional prompt/RAG PR trigger running `langfuse/experiment-action@v1.0.14`)
- **Modify:**
  - `src/worker/index.ts`, `src/worker/agent/executive-chat-agent.ts` (wire `langfuse.ts` + stream `onEnd`/`onError` flush)
  - `package.json` & `package-lock.json` (install `@langfuse/otel@6.2.0`, `@langfuse/tracing@6.2.0`, `@langfuse/client@6.2.0`, `@langfuse/vercel-ai-sdk@6.2.0`, `@opentelemetry/api@^1.9.0`, `@opentelemetry/sdk-trace-base@^2.0.1`; devDeps: `@playwright/test`, `@axe-core/playwright`; scripts: `"langfuse:local": "npx -y langfuse-lite serve"`, `"test:e2e": "playwright test"`, `"eval:experiment": "node --experimental-strip-types evals/experiments/run.ts"`, `"deploy": "wrangler d1 migrations apply DB --remote && wrangler deploy"`)
  - `docs/NOW.md` (final v1 ship state & post-launch maintenance notes)
- **Reference Only (Do Not Edit):**
  - `docs/ARCHITECTURE.md`, `docs/DESIGN.md`, `docs/INVARIANTS.md`

## 5. Exact Contracts, Schemas & Symbols

### 5.1 Required Secrets / GitHub Environment Variables
- `CLOUDFLARE_API_TOKEN` (scoped to Workers + D1 + Vectorize + R2), `CLOUDFLARE_ACCOUNT_ID`
- `GEMINI_API_KEY` (or AI Gateway BYOK alias `default`)
- `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL`
- Optional: `WEB_SEARCH_API_KEY` (app degrades gracefully if omitted)

### 5.2 Eval & E2E Threshold Floors (Do Not Relax!)
- Deterministic end-state graders (HITL blocking, DB outcome, zero-zombie retrieval, post-RAG language adherence): `>= 0.95` (`1.00` for zero-zombie leakage!)
- Paired security suite (adversarial refused + benign control answered, zero over-refusal): `>= 0.90`
- Gemini Faithfulness / Hallucination judge (reported in Langfuse Experiments, soft-warn on free-tier 429/503 flakes): target `>= 0.80`
- Playwright E2E (5–10 thin journeys): `0` console errors, `0` unexpected HTTP `>=400`, `0` critical/serious `axe-core` WCAG AA violations in **both** Light and Dark modes.

### 5.3 Final Live Verification Checklist
1. `wrangler deploy --dry-run` succeeds cleanly (bundle well under 64 MiB uncompressed).
2. `npm run verify:fast`, `npm run test:e2e`, and `npm run eval:experiment` (against `langfuse-lite` or Cloud) pass.
3. Expand-contract D1 migrations + `wrangler deploy` live on `workers.dev`.
4. Confirm real Langfuse Cloud trace arrives from a live chat turn with tool call + `TR <-> EN` switch preserving WebSocket + `0` console errors.

## 6. Atomic Commit Sequence
- [ ] **Commit 1 (WP1):** `feat(observability): add Langfuse JS v6 OTel tracing for Workers and langfuse-lite script`
  - Files: `src/worker/observability/langfuse.ts`, `src/worker/index.ts`, `src/worker/agent/executive-chat-agent.ts`, `tests/worker/langfuse-telemetry.worker.test.ts`, `package.json`, `package-lock.json`
  - Proof: `npm run test:worker` verifies immediate OTLP export, stream `onEnd` flush via `waitUntil`, zero `NodeSDK` imports, and safe no-op without keys.
- [ ] **Commit 2 (WP2):** `test(evals): add pure-TS Langfuse golden experiments with paired security cases`
  - Files: `evals/datasets/golden-cases.json`, `evals/experiments/run.ts`, `.github/workflows/evals.yml`, `package.json`
  - Proof: `npm run eval:experiment` runs cleanly against `langfuse-lite`; binary code graders and Faithfulness judge record scores in Langfuse; zero Python files added.
- [ ] **Commit 3 (WP3):** `test(e2e): add thin Playwright + axe-core WCAG AA suite covering Light/Dark and TR/EN`
  - Files: `playwright.config.ts`, `tests/e2e/executive.spec.ts`, `package.json`, `package-lock.json`
  - Proof: `npm run test:e2e` passes against built Worker / live URL with `0` console errors and `0` critical/serious `axe-core` issues.
- [ ] **Commit 4 (Final Ship):** Archive `007-observability-evals-and-live-ship.md`, run Final Release Audit (`VERDICT: PASS`), execute live `wrangler deploy` + Langfuse trace proof, update `docs/NOW.md`.
  - Proof: Live smoke E2E + Langfuse trace verified, `git status` clean, pushed to `origin/main`.

## 7. Pitfalls & Platform Guardrails
- Check Worker bundle size and startup behavior with `@langfuse/otel` early — if `@opentelemetry/exporter-trace-otlp-http` hits `workerd` friction, supply a minimal `fetch()` OTLP/JSON `SpanExporter` directly to `LangfuseSpanProcessor({ exporter })` (with `x-langfuse-ingestion-version: 4`).
- Never omit `exportMode: "immediate"` (`langfuse#9225` OOM risk) and always set `compression: "none"` on edge Workers.
- Respect Langfuse Hobby API limits (`30 req/min`, 30-day retention).
- For Playwright against built Workers, use Cloudflare's `createTestHarness()` or the live `workers.dev` URL (not legacy `unstable_dev`).

## 8. Orchestration & Verification Checkpoints
- **WP1 (Langfuse v6 + Worker Test)** -> **WP2 (Pure-TS Golden Evals) || WP3 (Thin Playwright + `axe-core` E2E)**.
- **Checkpoint Loop:** Blind Reviewer after each WP -> Final Release Audit (`VERDICT: PASS`) -> Final Live `wrangler deploy` + Smoke E2E + Langfuse trace proof -> Archive `007` + `handoff`.
