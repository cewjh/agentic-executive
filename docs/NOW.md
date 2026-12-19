# NOW — Current Workspace State

- **Last updated:** 2026-12-20
- **Current milestone:** **Plans `003`–`006` COMPLETE & LIVE** (`https://agentic-executive.cewjh-i.workers.dev`). Next: **Plan `007` (`007-observability-evals-and-live-ship.md`)**.

## Next, in Order
1. **Plan 003 (Done):** [`003-scaffold-and-foundation.md`](./plans/archive/003-scaffold-and-foundation.md) — Live scaffold, `src/shared/`, D1+FTS5 (`0df7a914-d65d-4583-a8ba-a383d3679b0f`), R2, Vectorize, AI Gateway, CI & Blind Reviewer `PASS`.
2. **Plan 004 (Done):** [`004-workspace-hub-and-marketplace.md`](./plans/archive/004-workspace-hub-and-marketplace.md) — OKLCH Light/Dark shell, `LocaleProvider` (`185/185` TR/EN), Marketplace, Workspace Hub CRUD/Kanban/Team/Tier-3 preview, live deploy & Blind Reviewer `PASS`.
3. **Plan 005 (Done):** [`005-knowledge-hub-and-workflows.md`](./plans/archive/005-knowledge-hub-and-workflows.md) — R2, `KnowledgeIngestWorkflow` + SSE, `@cf/google/embeddinggemma-2` RRF, 4-step conflicts, KB UI (`252/252` TR/EN), live zero-zombie smoke & Blind Reviewer `PASS`.
4. **Plan 006 (Done):** [`006-agent-core-hitl-and-genui.md`](./plans/archive/006-agent-core-hitl-and-genui.md) — `ExecutiveChatAgent` DO, 11 tools, MIME-hardened R2 attachments + 4 MiB hygiene, Tier 0–3 HITL (`44/44` tests), Executive Chat UI (`351/351` TR/EN), live deploy & Blind Reviewer `PASS`.
5. **Plan 007 (Next):** [`007-observability-evals-and-live-ship.md`](./plans/active/007-observability-evals-and-live-ship.md) — Langfuse v6, lean TS golden evals (code graders + paired security + thin Faithfulness judge), thin Playwright/`axe-core` E2E & final live check.

*(Before starting each plan `004`–`007`, run a brief pre-flight sync with exact versions/exports discovered in the prior archived plan.)*

## Locked Decisions
- **Stack & Deploy:** Single CF prod stack (`agentic-executive.cewjh-i.workers.dev`, no per-PR preview DBs in v1), React 19 + Vite (`@cloudflare/vite-plugin@^1.72.3`) + `agents()` + Hono, AI SDK v7 (`ai@^7.1.15`), `agents@0.37.1`, `@cloudflare/ai-chat@0.13.0`, Vitest 5 (`@cloudflare/vitest-plugin@^1.13.0`, `remoteBindings: false`), Biome `**` boundary rules, `scripts/seed.sql`.
- **Models & RAG:** `gemini-3.5-flash-lite` -> `@cf/google/gemma-4-26b-a4b-it`; locked `@cf/google/embeddinggemma-2` (`768d`) + D1 FTS5 RRF; `kb-docs`/`kb-memories` + D1 tombstone/`deleteByIds()`/`active` hydration; R2 binaries; Workflows + `toMarkdown()` + `WorkflowInstance.subscribe()`.
- **UI/UX & i18n:** Nordic Slate (Light) + Obsidian Command (Dark), Precision Teal, `Geist` + `Geist Mono`, Phosphor icons, Layout A, shared Workload/Overdue math, static `src/shared/skills.ts`, `Paraglide JS v3.5.1` (3 guardrails, post-RAG anchor).
- **Observability, Evals & Git:** Langfuse JS v6 (`BasicTracerProvider`, `exportMode: "immediate"`, `ctx.waitUntil`) + `langfuse-lite` + pure-TS golden evals (`Promptfoo redteam` & Online Evaluators post-v1); private `cewjh/agentic-executive` (`main`), POSIX `.githooks/`.

## Open Questions
- None (executing roadmap continuously; Plan `007` next). GitHub repo Secrets `CLOUDFLARE_API_TOKEN` & `CLOUDFLARE_ACCOUNT_ID` needed to enable auto-CD on `main`; `GEMINI_API_KEY` / `WEB_SEARCH_API_KEY` / `LANGFUSE_*` optional Worker secrets.

## Standing Context (Read Only When Needed)
- Architecture: [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) · Design & i18n: [`docs/DESIGN.md`](./DESIGN.md) · Invariants: [`docs/INVARIANTS.md`](./INVARIANTS.md) · Rules: [`AGENTS.md`](../AGENTS.md)
