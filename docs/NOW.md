# NOW — Current Workspace State

- **Last updated:** 2026-12-19
- **Current milestone:** M1 — Repo Harness & Architecture Bootstrap (in progress; finishing audit & GitHub push).

## Next, in Order
1. **M2 — UI/UX Research, Visual Mockups & `docs/DESIGN.md`:** Run current UI/UX research using installed design skills (`frontend-design`, `ui-ux-pro-max`, `design-system`, `web-design-guidelines`), generate visual design options (anti-AI-slop) for user approval, and lock tokens/specs in `docs/DESIGN.md`.
2. **M3 — Detailed Execution Plan(s) & Scaffold:** Write zero-history build plan(s) under `docs/plans/active/` combining `docs/ARCHITECTURE.md` + `docs/DESIGN.md`, then scaffold `package.json`, `wrangler.jsonc`, `.github/workflows/ci.yml`, and build features.

## Locked Decisions
- **Stack:** Single Cloudflare Worker (`compatibility_date >= "2026-08-04"`), React 19 + Vite (`@cloudflare/vite-plugin`), Hono, Vercel AI SDK v7 (`ai@^7.1.15`), Cloudflare Agents SDK (`agents@0.37.1` `createAI` + `AIChatAgent` DO, `@cloudflare/ai-chat@0.13.0`).
- **Models:** Primary `gemini-3.5-flash-lite` (AI Gateway `/google-ai-studio` BYOK) -> Fallback `@cf/google/gemma-4-26b-a4b-it` (Workers AI ZDR). Locked embedding: `@cf/google/embeddinggemma-2` (`768d`, EN+TR, multimodal, 154 Neurons/M).
- **Data & RAG:** D1 + FTS5 (RRF), two Vectorize indexes (`kb-docs`, `kb-memories`) with D1 tombstone + `deleteByIds()` + D1 `status = 'active'` hydration, R2 for binaries (already active on CF account), Workflows + `env.AI.toMarkdown()` + `WorkflowInstance.subscribe()`.
- **Product:** 3 Marketplace plugins (`Workspace Hub` unified Tasks+Team, `Knowledge Hub` Docs+Memories, `Web Research` default-on w/ graceful degradation), Structured-Hybrid Chat, Level-1 Static GenUI, semantic live status streaming, 4-tier deterministic HITL.
- **Observability & Evals:** Langfuse JS v6 (`BasicTracerProvider`, `exportMode: "immediate"`, `ctx.waitUntil`) + `langfuse-lite` + pure-TS Langfuse Experiments + Promptfoo red-teaming + Vitest 4 (`@cloudflare/vitest-plugin`).
- **Git & Remote:** Private repo `cewjh/agentic-executive` (`main` branch), zero-dep POSIX `.githooks/`.

## Open Questions
- **UI/UX visual direction & layout (deferred to M2):** Aesthetic palette, typography, navigation layout (chat-centric vs split workspace), and component density to be decided with visual mockups before writing `docs/DESIGN.md`.

## Standing Context (Read Only When Needed)
- Active Plan: [`docs/plans/active/001-repo-harness-and-architecture.md`](./plans/active/001-repo-harness-and-architecture.md)
- Architecture & Ruled Out: [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md)
- Invariants: [`docs/INVARIANTS.md`](./INVARIANTS.md)
- Agent Rules: [`AGENTS.md`](../AGENTS.md)
