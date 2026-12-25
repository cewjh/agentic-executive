# NOW — Current Workspace State

- **Last updated:** 2026-12-25
- **Current milestone:** **Plans `003`–`010` + Bulk Member Removal COMPLETE** — Live at [`agentic-executive.cewjh-i.workers.dev`](https://agentic-executive.cewjh-i.workers.dev). Adds sticky instant Tier-3 `BulkApprovalBar`, direct HITL invocation (no text double-confirm), atomic `workspace_bulk_create_members` & `workspace_bulk_remove_members` (2-query preview + fail-closed card, `15` tools), heterogeneous `workspace_bulk_update_tasks`, ASCII email hints, parallel prompt rules, serialized approval frames, and Langfuse ERROR spans.

## Completed Roadmap (Archived)
1. **003:** [`003-scaffold-and-foundation.md`](./plans/archive/003-scaffold-and-foundation.md) — Scaffold, `src/shared/`, D1+FTS5, R2, Vectorize, AI Gateway, CI (`PASS`).
2. **004:** [`004-workspace-hub-and-marketplace.md`](./plans/archive/004-workspace-hub-and-marketplace.md) — OKLCH shell, `LocaleProvider`, Marketplace, Workspace CRUD/Kanban/Team (`PASS`).
3. **005:** [`005-knowledge-hub-and-workflows.md`](./plans/archive/005-knowledge-hub-and-workflows.md) — R2, `KnowledgeIngestWorkflow`+SSE, `embeddinggemma-2` RRF, 4-step conflicts, KB UI (`PASS`).
4. **006:** [`006-agent-core-hitl-and-genui.md`](./plans/archive/006-agent-core-hitl-and-genui.md) — `ExecutiveChatAgent` DO, R2 attachments, Tier 0–3 HITL, Executive Chat UI (`PASS`).
5. **007:** [`007-observability-evals-and-live-ship.md`](./plans/archive/007-observability-evals-and-live-ship.md) — Langfuse v6 (`BasicTracerProvider`), golden evals (`30/30`), Playwright+`axe-core` (`PASS`).
6. **008:** [`008-agentic-rag-manifest-and-summaries.md`](./plans/archive/008-agentic-rag-manifest-and-summaries.md) — Migration `0002` (`kb_documents.summary`), async summarizer, zero-zombie manifest (`PASS`).
7. **009:** [`009-demo-isolation-rate-limits-and-security.md`](./plans/archive/009-demo-isolation-rate-limits-and-security.md) — Migration `0004` (`workspace_id`), `__Host-ae_ws`, rate limits/quotas, 96h reaper (`PASS`).
8. **010:** [`010-hitl-bulk-approvals-and-agent-reliability.md`](./plans/archive/010-hitl-bulk-approvals-and-agent-reliability.md) — `BulkApprovalBar`, `workspace_bulk_create_members`, heterogeneous task updates, `memberSummary`, ERROR spans (`PASS`).

## Verified Baselines
- `verify:fast`: `24/24` test files (`126/126` tests — 18 unit / 83 tests, 6 worker / 43 tests), Biome `144` files / `0` errors/warnings, 3 `tsc` projects `0` errors, TR/EN Paraglide parity (`406` keys).
- `build`: Worker & client built cleanly (`vite build`).
- Blind Reviewer: Round 2 **`PASS`** on `workspace_bulk_remove_members` + remediation (`302ac21`, `d88e060`).
- Local Playwright E2E: journeys `1, 2, 3, 4, 6, 7` passed (`0` severe `axe-core` WCAG AA violations in Light & Dark, `24–25` total `/api/`+`/agents/` calls, isolated contexts + Reset Demo verified). Journey `5` (`POST /api/kb/search`) requires remote Vectorize (run post-deploy against `workers.dev`).

## Active Secrets, Prod Prereqs & Auto-CD
- **GitHub Actions Auto-CD (Active on `main`):** `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are configured — every push to `main` runs `verify` → remote D1 migrations (`0001`–`0004`) → `cloudflare/wrangler-action@v4` deploy via [`.github/workflows/ci.yml`](../.github/workflows/ci.yml).
- **Worker secrets:** `SESSION_SECRET` (Plan 009, fail-closed in prod), `GEMINI_API_KEY`, and Langfuse tracing (`LANGFUSE_*`) are active; `WEB_SEARCH_API_KEY` remains optional for Web Research.
- **Cloudflare Storage Prereqs (Applied):** Vectorize `workspace_id` string metadata indexes active on `kb-docs` and `kb-memories`; R2 lifecycle rule `expire-demo-workspaces` (`workspaces/`, `4` days = `96h`) active on `agentic-executive-kb`.
- **Optional Dashboard-Only Layer 3 Controls:** AI Gateway (`agentic-executive-gw`) sliding rate-limit `30 req / 60s` + Langfuse Hobby 2 free alerts (`Billable units > 40,000`, `Observations > 300 / 1 day`).

## Standing Context (Read Only When Needed)
- Architecture: [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) · Design & i18n: [`docs/DESIGN.md`](./DESIGN.md) · Invariants: [`docs/INVARIANTS.md`](./INVARIANTS.md) · Rules: [`AGENTS.md`](../AGENTS.md)
