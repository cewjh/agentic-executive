---
name: testing-qa
description: Use when writing tests, running verification gates, setting up local Langfuse tracing, or performing E2E, RAG/agent eval, or red-team QA.
---

# Testing & QA — Agentic Executive

Match verification layers to the repository's pure TypeScript + Cloudflare Workers + Langfuse JS v6 stack. Never run slow E2E or paid LLM judges in `pre-commit`.

## 1. Tier 1 — Deterministic (`pre-commit` / Every PR, 5–15s, $0, Offline)
- **Tools:** `tsc --noEmit`, lint, **`Vitest 4`** + **`@cloudflare/vitest-plugin@^1.1.0`** + **`@msw/cloudflare`** + Vercel AI SDK **`MockLanguageModelV4`**.
- **Scope:**
  - Tool-call Zod v4 schemas, HITL risk-tier gating (Tier 0–3), plugin enable/disable isolation, graceful degradation when optional `Web Research` key is missing.
  - Embedding prefix rules (`embeddinggemma-2` text vs media) and D1 tombstone + `status = 'active'` hydration over Vectorize reads.
  - Remember `@cloudflare/vitest-plugin` uses **per-file** storage isolation — clean up D1/DO/R2 state in `beforeEach`/`afterEach`.
  - Never use legacy `@cloudflare/vitest-pool-workers` or `fetchMock` from `cloudflare:test`.

## 2. Tier 2 — Integration, Preview E2E & Conditional Quality Evals (PR CI)
- **Local tracing:** Use **`langfuse-lite`** (`npx -y langfuse-lite serve`) during local dev and smoke tests so Cloud Hobby quota (50k units/mo) stays untouched.
- **UI & API Smoke:** **`Playwright`** against **`wrangler preview --name pr-N`** (isolated preview D1/Vectorize IDs, auth-protected) checking core Chat, Workspace Hub, KB Inspector, live status pills, HITL cards, and zero console/`>=400` errors.
- **Pre-deploy Agent & RAG Evals (when `src/worker/`, prompts, or RAG code change — ONLY after Tier 1 passes):**
  - Pure-TS **`@langfuse/client@6.2.0`** `dataset.runExperiment()` executed via **`langfuse/experiment-action@v1.0.14`**.
  - Deterministic TS scorers (tool sequence, argument validity, citation presence, latency budget) + Langfuse-managed Ragas templates / thin Gemini judge (never send private prod traces to unpaid Gemini Free Tier).
  - Never sample traces during experiments (100% sampling required so items are not dropped).

## 3. Tier 3 — Nightly / Pre-Release & Live Monitoring
- **Security / Red-Teaming:** **`Promptfoo` (`promptfoo redteam`)** against staging/preview HTTP endpoints testing indirect prompt injection (PDF/image uploads), jailbreaks, and unauthorized tool invocation (`PROMPTFOO_DISABLE_TELEMETRY=1`).
- **Online Eval (Live Prod, Async):** Langfuse Managed Online Evaluators sampling ~10–20% of prod traces with zero user latency; promote real failures to golden datasets.

## 4. Non-Negotiable Guardrails
- **Deterministic gate first:** Never invoke LLM judges if lint, typecheck, schema, or unit tests fail.
- **No threshold relaxation:** Never lower eval thresholds, weaken assertions, or skip failing tests inside the same change to force green CI.
- **Zero tolerance for flakiness:** Fix or isolate flaky tests immediately.
- **Bug -> Regression:** Every escaped bug, hallucination, or conflict-detection miss becomes a permanent Vitest test or Langfuse golden dataset case.
