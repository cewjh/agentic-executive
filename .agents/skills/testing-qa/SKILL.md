---
name: testing-qa
description: Use when writing tests, running verification gates, setting up local Langfuse tracing, or performing E2E or RAG/agent golden evals.
---

# Testing & QA — Agentic Executive

Match verification layers to the repository's lean pure-TypeScript + Cloudflare Workers + Langfuse JS v6 stack. Never run slow E2E or paid LLM judges in `pre-commit`.

## 1. Tier 1 — Deterministic (`pre-commit` / Every PR, 5–15s, $0, Offline)
- **Static & Boundaries:** `tsc --noEmit` + **`Biome`** (`noRestrictedImports` + `overrides` enforces `src/shared` / `src/client` / `src/worker` forbidden imports natively — no custom AST boundary script).
- **Tests:** **`Vitest 5`** + **`@cloudflare/vitest-plugin@^1.13.0`** + **`@msw/cloudflare`** + Vercel AI SDK **`MockLanguageModelV4`**.
- **Scope:**
  - Tool-call Zod v4 schemas, deterministic HITL gating (Tier 0–3), plugin enable/disable isolation, graceful degradation when optional `Web Research` key is missing, Workload/Overdue math, TR/EN `Intl` helpers.
  - Embedding prefix rules (`embeddinggemma-2` text vs media) and D1 tombstone + `status = 'active'` hydration over Vectorize reads.
  - **`@cloudflare/vitest-plugin` rules:** per-file storage isolation (clean up D1/DO/R2 in `beforeEach`/`afterEach`); pass JS ISO timestamps as bound SQL params (fake timers do not affect SQLite `CURRENT_TIMESTAMP`); use static top-level imports inside Worker/DO handlers.
  - Never use legacy `@cloudflare/vitest-pool-workers` or `fetchMock` from `cloudflare:test`.

## 2. Tier 2 — Thin Browser Smoke E2E & Golden Evals
- **Local tracing:** Use **`langfuse-lite`** (`npx -y langfuse-lite serve`) during local dev and manual trace review (20–50 real traces beat premature judges).
- **Thin Browser Smoke E2E (5–10 critical journeys):** **`Playwright`** + **`@axe-core/playwright`** against local built Worker (`createTestHarness()`) or the live `workers.dev` URL (Light/Dark AA contrast, TR/EN zero-reload WS preservation, Workspace/KB/HITL flows, `0` console / `>=400` errors). Skip maintaining a duplicate `happy-dom` + RTL suite.
- **Medium and large changes, before the push:** cover every changed user-facing behavior with a Playwright E2E test (`tests/e2e/executive.spec.ts`) and run the whole local E2E suite (`npm run test:e2e`; `npm run verify:fast` and `.githooks/pre-commit` do not include E2E). Local runs require `.dev.vars` (`ENVIRONMENT=local`) for `/api/session`; journeys needing remote bindings (e.g., Vectorize KB search) are verified post-release instead.
- **Medium and large changes, after the release:** because v1 has no separate staging site, try the main user scenarios end to end on the live `workers.dev` deployment (`E2E_BASE_URL=<live-url>` with real services instead of mocks) in an isolated demo session. Tell a failure of the change from an outside limit by Worker/Langfuse logs, clean up the test data (or reset the demo session), and report what was not tried.
- **Pre-deploy Golden Evals (`npm run eval:experiment`, manual or prompt/RAG PRs — ONLY after Tier 1 passes):**
  - Pure-TS **`@langfuse/client@6.2.0`** `dataset.runExperiment()` (100% sampling) with:
    - **15–25 error-driven golden cases** graded by **binary `PASS/FAIL` end-state code graders** (DB outcome, HITL pause, zero-zombie leakage, post-RAG reply language — not brittle exact tool-call sequences).
    - **10–15 paired adversarial & benign look-alike security cases** (prevents over-refusal blindness).
    - **Thin ~25-line Gemini Faithfulness/Hallucination judge** (binary `PASS/FAIL` + reason; never send private prod traces to unpaid Gemini Free Tier).

## 3. Post-v1 / Optional (Do Not Add in v1)
- Automated **`Promptfoo redteam`** CI scans (high cost & over-refusal blindness) — defer to post-v1 manual audit if needed.
- Automated **Langfuse Managed Online Evaluators** — enable via Langfuse UI post-launch once real traffic exists.
- Dedicated static `staging` environment / per-PR preview DBs — add only when live users or a 2nd developer arrive.

## 4. Non-Negotiable Guardrails
- **Deterministic gate first:** Never invoke LLM judges if lint, typecheck, schema, or unit tests fail.
- **No threshold relaxation:** Never lower eval thresholds, weaken assertions, or skip failing tests inside the same change to force green CI.
- **Zero tolerance for flakiness:** Fix or isolate flaky tests immediately.
- **Bug -> Regression:** Every escaped bug, hallucination, or conflict-detection miss becomes a permanent Vitest test or Langfuse golden dataset case.
