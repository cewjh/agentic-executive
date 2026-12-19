# NOW — Current Workspace State

- **Last updated:** 2026-12-19
- **Current milestone:** M1 (Harness & Architecture) & M2 (UI/UX & TR/EN i18n) **complete** (Blind Reviewer `VERDICT: PASS`). Next: **M3 — Detailed Zero-History Build Plans**.

## Next, in Order
1. **M3 — Detailed Execution Plan(s) & Scaffold:** Combine `docs/ARCHITECTURE.md`, `docs/DESIGN.md`, and `docs/INVARIANTS.md` into modular zero-history build plan(s) under `docs/plans/active/` (scaffold, D1/R2/Vectorize migrations, `Workspace Hub`, `Knowledge Hub` + Workflows, `AIChatAgent` + HITL + GenUI + i18n, `Web Research`, CI/Evals), then execute.

## Locked Decisions
- **Stack:** Single CF Worker (`compatibility_date >= "2026-08-04"`), React 19 + Vite (`@cloudflare/vite-plugin`), Hono, Vercel AI SDK v7 (`ai@^7.1.15`), CF Agents SDK (`agents@0.37.1` `createAI` + `AIChatAgent` DO, `@cloudflare/ai-chat@0.13.0`).
- **Models & RAG:** `gemini-3.5-flash-lite` -> `@cf/google/gemma-4-26b-a4b-it`; locked `@cf/google/embeddinggemma-2` (`768d`) + D1 FTS5 (RRF); Vectorize `kb-docs`/`kb-memories` + D1 tombstone/`deleteByIds()`/`active` hydration; R2 binaries; Workflows + `toMarkdown()` + `WorkflowInstance.subscribe()`.
- **Product:** 3 toggleable default-on plugins (`Workspace Hub` unified Tasks+Team, `Knowledge Hub` Docs+Memories, `Web Research` graceful BYOK), Structured-Hybrid Chat, Level-1 Static GenUI, live status streaming, 4-tier deterministic HITL.
- **UI/UX & Workload:** **Nordic Slate (Light)** + **Obsidian Command (Dark)**, unified Precision Teal accent, self-hosted `Geist` + `Geist Mono`, Phosphor icons, Layout A (collapsible left rail + `720px` chat + on-demand split pane), shared deterministic `Overdue` & `Team Workload %` helpers in `src/shared/`.
- **i18n (TR/EN):** `Paraglide JS v3.5.1` (zero-reload `LocaleProvider`, cookie-first, local plugin, explicit `{ locale }` in DO/Workflows, post-RAG reply-language anchor).
- **Observability, Evals & Git:** Langfuse JS v6 (`BasicTracerProvider`, `exportMode: "immediate"`, `ctx.waitUntil`) + `langfuse-lite` + TS Langfuse Experiments + Promptfoo red-team + Vitest 4 (`@cloudflare/vitest-plugin`); private `cewjh/agentic-executive` (`main`), POSIX `.githooks/`.

## Open Questions
- None (ready to decompose M3 detailed implementation plans).

## Standing Context (Read Only When Needed)
- Archived M2 Design Plan: [`docs/plans/archive/002-ui-ux-design-and-i18n.md`](./plans/archive/002-ui-ux-design-and-i18n.md)
- Architecture & Ruled Out: [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md)
- Design System & i18n: [`docs/DESIGN.md`](./DESIGN.md)
- Invariants: [`docs/INVARIANTS.md`](./INVARIANTS.md)
- Agent Rules: [`AGENTS.md`](../AGENTS.md)
