# NOW — Current Workspace State

- **Last updated:** 2026-12-19
- **Current milestone:** M1 (Harness), M2 (UI/UX & i18n), and **M3 Lean Plans (`003`–`007`) synced**. Next: **Execute `003-scaffold-and-foundation.md`** (awaiting user go-ahead; deploys live to CF from `003`!).

## Next, in Order
1. **Plan 003:** [`003-scaffold-and-foundation.md`](./plans/active/003-scaffold-and-foundation.md) — Scaffold, `src/shared/` (incl. static `skills.ts`), D1+FTS5, Biome boundaries, prod CF stack, CI & initial live `wrangler deploy`.
2. **Plan 004:** [`004-workspace-hub-and-marketplace.md`](./plans/active/004-workspace-hub-and-marketplace.md) — OKLCH shell, `LocaleProvider`, Marketplace, Workspace Hub & live deploy.
3. **Plan 005:** [`005-knowledge-hub-and-workflows.md`](./plans/active/005-knowledge-hub-and-workflows.md) — R2, Workflows + SSE, dual Vectorize RRF, conflict detection, KB UI & live deploy.
4. **Plan 006:** [`006-agent-core-hitl-and-genui.md`](./plans/active/006-agent-core-hitl-and-genui.md) — `AIChatAgent`, 11 tools, HITL, Executive Chat UI & live deploy.
5. **Plan 007:** [`007-observability-evals-and-live-ship.md`](./plans/active/007-observability-evals-and-live-ship.md) — Langfuse v6, lean TS golden evals (code graders + paired security + thin Faithfulness judge), thin Playwright/`axe-core` E2E & final live check.

*(Before starting each plan `004`–`007`, run a brief pre-flight sync with exact versions/exports discovered in the prior archived plan.)*

## Locked Decisions
- **Stack & Deploy:** Single CF prod stack deployed iteratively from `003` (no per-PR preview DBs in v1), React 19 + Vite + `agents()` + Hono, AI SDK v7 (`ai@^7.1.15`), `agents@0.37.1`, `@cloudflare/ai-chat@0.13.0`, Vitest 4 (`@cloudflare/vitest-plugin@^1.1.0`), Biome `noRestrictedImports`.
- **Models & RAG:** `gemini-3.5-flash-lite` -> `@cf/google/gemma-4-26b-a4b-it`; locked `@cf/google/embeddinggemma-2` (`768d`) + D1 FTS5 RRF; `kb-docs`/`kb-memories` + D1 tombstone/`deleteByIds()`/`active` hydration; R2 binaries; Workflows + `toMarkdown()` + `WorkflowInstance.subscribe()`.
- **UI/UX & i18n:** Nordic Slate (Light) + Obsidian Command (Dark), Precision Teal, `Geist` + `Geist Mono`, Phosphor icons, Layout A, shared Workload/Overdue math, static `src/shared/skills.ts`, `Paraglide JS v3.5.1` (3 guardrails, post-RAG anchor).
- **Observability, Evals & Git:** Langfuse JS v6 (`BasicTracerProvider`, `exportMode: "immediate"`, `ctx.waitUntil`) + `langfuse-lite` + pure-TS golden evals (`Promptfoo redteam` & Online Evaluators post-v1); private `cewjh/agentic-executive` (`main`), POSIX `.githooks/`.

## Open Questions
- None (awaiting user approval to execute Plan `003` incl. live CF resource provisioning).

## Standing Context (Read Only When Needed)
- Architecture: [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) · Design & i18n: [`docs/DESIGN.md`](./DESIGN.md) · Invariants: [`docs/INVARIANTS.md`](./INVARIANTS.md) · Rules: [`AGENTS.md`](../AGENTS.md)
