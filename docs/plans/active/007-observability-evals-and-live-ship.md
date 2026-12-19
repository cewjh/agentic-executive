# Plan 007: Langfuse v6 Observability, Pure-TS Evals, Playwright E2E & Live Ship

## 1. Objective & Explicit Non-Goals
- **Goal:** Instrument **Langfuse JS v6** safely on Cloudflare Workers (`BasicTracerProvider` + `exportMode: "immediate"` + `ctx.waitUntil(forceFlush())` + local `langfuse-lite` dev workflow), build the pure-TypeScript **Langfuse Experiments** golden suite (`dataset.runExperiment()` + `langfuse/experiment-action@v1.0.14`) and **Promptfoo red-teaming** suite (`promptfoo redteam`), add **Playwright E2E + `axe-core` WCAG AA** tests (Light/Dark, TR/EN zero-reload WS preservation, 0-plugin vs 3-plugin flow, HITL cards, live workload/overdue math), pass Final Release Audit, and ship atomically to live Cloudflare Workers with verified post-deploy smoke checks.
- **Non-Goals (Do Not Build):**
  - No Python `uv` / `pytest` / DeepEval sidecar.
  - No legacy Langfuse v3 `langfuse` package or `POST /api/public/ingestion`.
  - No OpenTelemetry `NodeSDK` in Worker code.
  - No self-hosted production Langfuse Docker infra (use Langfuse Cloud Hobby 50k units/mo + local `langfuse-lite`).

## 2. Environment & Locked Decisions
- **Pre-Flight Sync:** Read archived `003`–`006` plans and verify actual Worker entrypoints, `wrangler.jsonc` IDs, AI Gateway ID, and GitHub secrets names before executing WPs.
- **Langfuse JS v6 on Cloudflare Workers (Invariant #5):**
  - Packages: `@langfuse/otel@6.2.0`, `@langfuse/tracing@6.2.0`, `@langfuse/client@6.2.0`, `@langfuse/vercel-ai-sdk@6.2.0`, `@opentelemetry/api@^1.9.0`, `@opentelemetry/sdk-trace-base@^2.0.1`.
  - **Required Pattern:** Use **`BasicTracerProvider`** (NOT `NodeSDK` or `NodeTracerProvider`!) + `new LangfuseSpanProcessor({ exportMode: "immediate", compression: "none", publicKey, secretKey, baseUrl })` + `setLangfuseTracerProvider(...)` + `registerTelemetry(new LangfuseVercelAiSdkIntegration())` + **`ctx.waitUntil(processor.forceFlush())`**.
  - For streaming responses (`streamText`), end spans inside `onEnd`/`onError` **before** calling `forceFlush()`.
  - Propagate attributes (`userId`, `sessionId`, `locale`, `activePlugins`) via `propagateAttributes(...)`.
  - Keep smart default span filter enabled (never leak HTTP/D1 infra spans into the 50k/mo Hobby quota).
  - Local dev & CI smoke runs target **`langfuse-lite`** (`npx -y langfuse-lite serve`, single SQLite file, zero Cloud quota burn).
- **Pure-TS Eval Stack:**
  - **Pre-Deploy / CI (`evals/experiments/`):** `@langfuse/client@6.2.0` `dataset.runExperiment()` executed via **`langfuse/experiment-action@v1.0.14`**. **100% sampling** required during experiments so items never silently drop.
  - **Online Eval (Live Prod, Async):** Document & configure Langfuse Managed Online Evaluators sampling `10–20%` of prod traces with zero user latency (never send private/confidential prod traces to unpaid Gemini Free judge!).
  - **Security / Red-Teaming (`evals/redteam/`):** `promptfoo@0.128.0` (`PROMPTFOO_DISABLE_TELEMETRY=1`) testing indirect prompt injection (malicious PDF/image text), jailbreaks, and unauthorized tool invocation against the Preview Worker URL. Flag remote-only Promptfoo plugins explicitly (`PROMPTFOO_DISABLE_REDTEAM_REMOTE_GENERATION=true` option for zero third-party egress).
- **Atomic Production Ship:** Backward-compatible expand-contract D1 migrations (`wrangler d1 migrations apply DB --remote`) -> `wrangler deploy` -> post-deploy live smoke E2E (`0` HTTP `>=400`, CORS, or console errors) + verify real Langfuse Cloud trace arrives.

## 3. Ruled Out (Do Not Re-Propose)
- **OpenTelemetry `NodeSDK` in Workers:** Targets Node.js 22+ and fails/bloats V8 isolates.
- **Legacy `langfuse` v3 or `POST /api/public/ingestion`:** Removed from Langfuse Cloud on Nov 16, 2026.
- **Evalite:** Officially deprecated/archived Nov 9, 2026.
- **DeepEval Python sidecar:** Unnecessary polyglot friction in a pure TS repo.
- **Lowering eval thresholds or skipping failing tests inside a PR:** Strictly forbidden (Invariant #11).
- **Unauthenticated public preview URLs calling live LLM keys:** Protect `wrangler preview` URLs with Cloudflare Access or preview bearer secret.
- **Cloudflare Workers Observability `persist: true` accidentally doubling billing:** Set `"persist": false` if enabling Cloudflare native trace export solely for external forwarding.

## 4. Strict File Scope
- **Create:**
  - `src/worker/observability/langfuse.ts` (per-request/lazy `BasicTracerProvider`, `LangfuseSpanProcessor`, `flushLangfuse(ctx)`, safe no-op when keys absent)
  - `tests/worker/langfuse-telemetry.worker.test.ts` (asserts spans flush cleanly to mock OTLP endpoint via `ctx.waitUntil` and no-ops safely when unconfigured)
  - `evals/datasets/golden-cases.json` (30-40 TR + EN cases: Workspace triage, Overdue/Workload accuracy, RAG faithfulness, post-RAG anti-drift, memory conflict detection, Tier 1-3 HITL gating, 0-plugin standalone behavior, missing-key Web Research degradation)
  - `evals/experiments/run.ts` (pure-TS `@langfuse/client` experiment script w/ deterministic trajectory/citation/HITL scorers + optional Gemini judge + `RegressionError`)
  - `evals/redteam/promptfooconfig.yaml`
  - `playwright.config.ts`
  - `tests/e2e/executive.spec.ts` (Light/Dark + `axe-core` AA contrast, TR/EN zero-reload switch preserving live WS, 0-plugin vs 3-plugin toggle, Workspace CRUD + live Workload/Overdue bars, KB upload SSE + soft-delete undo + conflict card, HITL Tier 1-3 cards & immutable receipts)
  - `.github/workflows/evals-and-deploy.yml` (conditional PR Langfuse experiment + weekly/manual Promptfoo red-team + `main` atomic migrate+deploy+smoke)
- **Modify:**
  - `src/worker/index.ts`, `src/worker/agent/executive-chat-agent.ts` (wire `langfuse.ts` + stream `onEnd`/`onError` flush)
  - `package.json` & `package-lock.json` (install `@langfuse/otel@6.2.0`, `@langfuse/tracing@6.2.0`, `@langfuse/client@6.2.0`, `@langfuse/vercel-ai-sdk@6.2.0`, `@opentelemetry/api@^1.9.0`, `@opentelemetry/sdk-trace-base@^2.0.1`; devDeps: `@playwright/test`, `@axe-core/playwright`, `promptfoo@0.128.0`; scripts: `"langfuse:local": "npx -y langfuse-lite serve"`, `"test:e2e": "playwright test"`, `"eval:experiment": "node --experimental-strip-types evals/experiments/run.ts"`, `"eval:redteam": "promptfoo redteam run -c evals/redteam/promptfooconfig.yaml"`, `"deploy": "wrangler d1 migrations apply DB --remote && wrangler deploy"`)
  - `docs/NOW.md` (final v1 ship state & post-launch maintenance notes)
- **Reference Only (Do Not Edit):**
  - `docs/ARCHITECTURE.md`, `docs/DESIGN.md`, `docs/INVARIANTS.md`

## 5. Exact Contracts, Schemas & Symbols

### 5.1 Required Secrets / GitHub Environment Variables
- **GitHub Environments (`preview` vs `production`):**
  - `CLOUDFLARE_API_TOKEN` (scoped to Workers + D1 + Vectorize + R2), `CLOUDFLARE_ACCOUNT_ID`
  - `GEMINI_API_KEY` (or AI Gateway BYOK alias `default`)
  - `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL` (separate preview vs prod projects/environments)
  - Optional: `WEB_SEARCH_API_KEY` (for `Web Research` plugin; app degrades gracefully if omitted)
  - Optional: `PREVIEW_AUTH_TOKEN` (protects preview URLs)

### 5.2 Eval Threshold Floors (Do Not Relax!)
- Deterministic tool-selection & HITL tier gating accuracy: `>= 0.95`
- Post-RAG reply-language adherence (TR query w/ EN docs & EN query w/ TR docs): `>= 0.95`
- RAG Faithfulness / Citation presence (golden subset): `>= 0.80`
- Zero-zombie post-delete retrieval leakage: `1.00` (0% leaked deleted/superseded items)
- Playwright E2E: `0` console errors, `0` unexpected HTTP `>=400`, `0` critical/serious `axe-core` WCAG AA violations in **both** Light and Dark modes.

### 5.3 Live Deployment Verification Checklist
1. Confirm `wrangler deploy --dry-run` succeeds cleanly and bundle stays well within Workers limits (64 MiB uncompressed).
2. Confirm Tier-1 (`npm run verify:fast`), Tier-2 (`tests/e2e/executive.spec.ts` against preview URL), and conditional `eval:experiment` all pass.
3. Run `wrangler d1 migrations apply DB --remote` (expand-contract verified) -> seed demo data idempotently if DB empty -> `wrangler deploy`.
4. Verify live URL: `/api/health` returns `200`, SPA serves cleanly without invoking Worker on static assets, real chat turn + tool call + Langfuse trace verified, TR/EN switch preserves WS, Light/Dark contrast verified, `0` console errors.

## 6. Atomic Commit Sequence
- [ ] **Commit 1 (WP1):** `feat(observability): add Langfuse JS v6 OTel tracing for Workers and langfuse-lite script`
  - Files: `src/worker/observability/langfuse.ts`, `src/worker/index.ts`, `src/worker/agent/executive-chat-agent.ts`, `tests/worker/langfuse-telemetry.worker.test.ts`, `package.json`, `package-lock.json`
  - Proof: `npm run test:worker` verifies immediate OTLP export, stream `onEnd` flush via `waitUntil`, zero `NodeSDK` imports, and safe no-op without keys.
- [ ] **Commit 2 (WP2):** `test(evals): add pure-TS Langfuse experiments and Promptfoo red-team configs`
  - Files: `evals/datasets/golden-cases.json`, `evals/experiments/run.ts`, `evals/redteam/promptfooconfig.yaml`, `package.json`
  - Proof: `eval:experiment` runs cleanly against `langfuse-lite` or preview; deterministic scorers pass; zero Python files added.
- [ ] **Commit 3 (WP3):** `test(e2e): add Playwright + axe-core WCAG AA suite covering Light/Dark and TR/EN`
  - Files: `playwright.config.ts`, `tests/e2e/executive.spec.ts`, `package.json`
  - Proof: `npm run test:e2e` passes against local dev / preview URL with `0` console errors and `0` critical/serious `axe-core` issues.
- [ ] **Commit 4 (WP4):** `ci(deploy): add evals, red-team, and atomic migrate+deploy GitHub Actions workflow`
  - Files: `.github/workflows/evals-and-deploy.yml`
  - Proof: Valid YAML; dry-run `wrangler deploy --dry-run` green.
- [ ] **Commit 5 (Final Ship):** Archive `007-observability-evals-and-live-ship.md`, run Final Release Audit (`VERDICT: PASS`), execute atomic live deploy + smoke verification, update `docs/NOW.md`.

## 7. Pitfalls & Platform Guardrails
- Check Worker bundle size and startup behavior with `@langfuse/otel` early — if `@opentelemetry/exporter-trace-otlp-http` hits `workerd` friction, supply a minimal `fetch()` OTLP/JSON `SpanExporter` directly to `LangfuseSpanProcessor({ exporter })` (with `x-langfuse-ingestion-version: 4`).
- Never omit `exportMode: "immediate"` — buffered spans leak agent state and OOM Workers/DOs (`langfuse#9225`).
- Set `compression: "none"` on edge Workers.
- Do not forget Langfuse Hobby API limits (`30 req/min`, 30-day retention) when writing nightly batch readers.

## 8. Orchestration & Verification Checkpoints
- **WP1 (Langfuse v6 + Worker Test)** -> **WP2 (Pure-TS Evals & Red-Team) || WP3 (Playwright + `axe-core` E2E)** -> **WP4 (GitHub Actions CI/Deploy)**.
- **Checkpoint Loop:** Blind Reviewer after each WP -> Final Release Audit (`VERDICT: PASS`) -> Atomic Remote D1 Migrate + `wrangler deploy` -> Live Smoke E2E + Langfuse trace proof -> Archive `007` + `handoff`.
