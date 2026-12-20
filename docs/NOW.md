# NOW — Current Workspace State

- **Last updated:** 2026-12-20
- **Current milestone:** **v1 SHIPPED & LIVE + Plan 008 COMPLETE (ready to push)** — Plans **`003`–`007` live** at [`https://agentic-executive.cewjh-i.workers.dev`](https://agentic-executive.cewjh-i.workers.dev) (Version `e13df3c9-2121-43d1-b7a6-bcd31c7fa122`, `113 ms` startup), plus post-v1 inline **`json-render` GenUI charts** and **Plan 008** (dynamic Agentic RAG manifest, core memories & ingestion doc summaries).

## Completed Roadmap (Archived)
1. **Plan 003 (Done):** [`003-scaffold-and-foundation.md`](./plans/archive/003-scaffold-and-foundation.md) — Live scaffold, `src/shared/`, D1+FTS5 (`0df7a914-d65d-4583-a8ba-a383d3679b0f`), R2, Vectorize, AI Gateway, CI & Blind Reviewer `PASS`.
2. **Plan 004 (Done):** [`004-workspace-hub-and-marketplace.md`](./plans/archive/004-workspace-hub-and-marketplace.md) — OKLCH Light/Dark shell, `LocaleProvider`, Marketplace, Workspace Hub CRUD/Kanban/Team/Tier-3 preview & Blind Reviewer `PASS`.
3. **Plan 005 (Done):** [`005-knowledge-hub-and-workflows.md`](./plans/archive/005-knowledge-hub-and-workflows.md) — R2, `KnowledgeIngestWorkflow` + SSE, `@cf/google/embeddinggemma-2` RRF, 4-step conflicts, KB UI, live zero-zombie smoke & Blind Reviewer `PASS`.
4. **Plan 006 (Done):** [`006-agent-core-hitl-and-genui.md`](./plans/archive/006-agent-core-hitl-and-genui.md) — `ExecutiveChatAgent` DO, 11 tools, MIME-hardened R2 attachments + 4 MiB hygiene, Tier 0–3 HITL, Executive Chat UI (`351/351` TR/EN) & Blind Reviewer `PASS`.
5. **Plan 007 (Done):** [`007-observability-evals-and-live-ship.md`](./plans/archive/007-observability-evals-and-live-ship.md) — Langfuse JS v6 (`BasicTracerProvider`, ZDR suppression, `mediaUploadEnabled: false`, `turnAttributes`), pure-TS golden evals (`30/30`), live Playwright + `axe-core` WCAG AA (`6/6`), final deploy & Blind Auditor `PASS`.
6. **Plan 008 (Done):** [`008-agentic-rag-manifest-and-summaries.md`](./plans/archive/008-agentic-rag-manifest-and-summaries.md) — Expand-contract migration `0002` (`kb_documents.summary` + manifest indexes), async `KnowledgeIngestWorkflow` summarizer (`streamText`), single-batch zero-zombie KB manifest + core memories at prompt tail (cache-safe + untrusted-data boundary), `kb_search` query-rewrite hints & Blind Reviewer `PASS`.

## Verified Baselines
- `verify:fast`: `19/19` test files (`77/77` tests), Biome `133` files / `0` errors/warnings.
- `build`: Worker `5,015.42 kB` (`1,134.76 kB` gzip), client built cleanly (`4.48s`).
- `eval:experiment`: `30/30` (`deterministic=1`, `zero_zombie=1`, `paired_security=1`).
- Live E2E (`workers.dev`): `6/6` passed (`20.4s`), `0` console/HTTP `>=400` errors, `0` critical/serious `axe-core` WCAG AA violations (Light & Dark).

## Active Secrets & Auto-CD
- **GitHub Actions Auto-CD (Active on `main`):** `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are configured — every push to `main` runs `verify` → remote D1 migrations → `cloudflare/wrangler-action@v4` deploy via [`.github/workflows/ci.yml`](../.github/workflows/ci.yml). No manual `wrangler deploy` needed.
- **Worker secrets:** Live LLM (`GEMINI_API_KEY`) and Langfuse tracing (`LANGFUSE_*`) are active; `WEB_SEARCH_API_KEY` remains optional for Web Research.

## Standing Context (Read Only When Needed)
- Architecture: [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) · Design & i18n: [`docs/DESIGN.md`](./DESIGN.md) · Invariants: [`docs/INVARIANTS.md`](./INVARIANTS.md) · Rules: [`AGENTS.md`](../AGENTS.md)
