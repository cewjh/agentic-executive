# NOW — Current Workspace State

- **Last updated:** 2026-12-22
- **Current milestone:** **Plans `003`–`010` COMPLETE** — Live at [`https://agentic-executive.cewjh-i.workers.dev`](https://agentic-executive.cewjh-i.workers.dev). **Plan 010** adds risk-aware bulk HITL approvals (`BulkApprovalBar` separating Tier 2 and Tier 3 with aggregate impact + fail-closed checkbox), atomic `workspace_bulk_create_members`, heterogeneous `updates[]` on `workspace_bulk_update_tasks`, deterministic `workspace_search.memberSummary`, serialized `cf_agent_tool_approval` frames, Tier-1 `not-applicable` cleanup, and Langfuse ERROR spans + non-locking `TOOL_CALL_FAILED` notice.

## Completed Roadmap (Archived)
1. **Plan 003 (Done):** [`003-scaffold-and-foundation.md`](./plans/archive/003-scaffold-and-foundation.md) — Live scaffold, `src/shared/`, D1+FTS5 (`0df7a914-d65d-4583-a8ba-a383d3679b0f`), R2, Vectorize, AI Gateway, CI & Blind Reviewer `PASS`.
2. **Plan 004 (Done):** [`004-workspace-hub-and-marketplace.md`](./plans/archive/004-workspace-hub-and-marketplace.md) — OKLCH Light/Dark shell, `LocaleProvider`, Marketplace, Workspace Hub CRUD/Kanban/Team/Tier-3 preview & Blind Reviewer `PASS`.
3. **Plan 005 (Done):** [`005-knowledge-hub-and-workflows.md`](./plans/archive/005-knowledge-hub-and-workflows.md) — R2, `KnowledgeIngestWorkflow` + SSE, `@cf/google/embeddinggemma-2` RRF, 4-step conflicts, KB UI, live zero-zombie smoke & Blind Reviewer `PASS`.
4. **Plan 006 (Done):** [`006-agent-core-hitl-and-genui.md`](./plans/archive/006-agent-core-hitl-and-genui.md) — `ExecutiveChatAgent` DO, 11 tools, MIME-hardened R2 attachments + 4 MiB hygiene, Tier 0–3 HITL, Executive Chat UI (`351/351` TR/EN) & Blind Reviewer `PASS`.
5. **Plan 007 (Done):** [`007-observability-evals-and-live-ship.md`](./plans/archive/007-observability-evals-and-live-ship.md) — Langfuse JS v6 (`BasicTracerProvider`, ZDR suppression, `mediaUploadEnabled: false`, `turnAttributes`), pure-TS golden evals (`30/30`), live Playwright + `axe-core` WCAG AA (`6/6`), final deploy & Blind Auditor `PASS`.
6. **Plan 008 (Done):** [`008-agentic-rag-manifest-and-summaries.md`](./plans/archive/008-agentic-rag-manifest-and-summaries.md) — Expand-contract migration `0002` (`kb_documents.summary` + manifest indexes), async `KnowledgeIngestWorkflow` summarizer (`streamText`), single-batch zero-zombie KB manifest + core memories at prompt tail (cache-safe + untrusted-data boundary), `kb_search` query-rewrite hints & Blind Reviewer `PASS`.
7. **Plan 009 (Done):** [`009-demo-isolation-rate-limits-and-security.md`](./plans/archive/009-demo-isolation-rate-limits-and-security.md) — Expand-contract migration `0004` (`workspaces`, `workspace_plugins`, `workspace_usage`, `workspace_id` + FTS5 v2), signed `__Host-ae_ws` cookie, Vectorize `workspace_id` metadata indexes, 3-layer rate limits (`ratelimits` incl. `2/10s` chat burst + atomic `50/day` chat & `5/day` upload quotas), CSWSH/IDOR/header hardening, 96h Cron/R2/DO reaper + LRU vector guard, minimal TR/EN UI (`Demo · 96h/96s`, reset dialog, quota counters) & 3-round Blind Reviewer **`PASS`**.
8. **Plan 010 (Done):** [`010-hitl-bulk-approvals-and-agent-reliability.md`](./plans/archive/010-hitl-bulk-approvals-and-agent-reliability.md) — Risk-tiered `BulkApprovalBar` (Tier-2 batch approve/decline; Tier-3 aggregate impact + fail-closed unknown-preview checkbox), atomic `createUsersBulk` + `workspace_bulk_create_members` (`14` total tools), flat heterogeneous `updates[]` on `workspace_bulk_update_tasks`, `workspace_search.memberSummary` (`GROUP BY status`), serialized `cf_agent_tool_approval` DO frames, Tier-1 `not-applicable` HITL cleanup, `onStepEnd`/`onError` Langfuse ERROR spans + non-locking `TOOL_CALL_FAILED` notice, TR/EN parity (`402` keys), & 2-round Blind Reviewer **`PASS`**.

## Verified Baselines
- `verify:fast`: `24/24` test files (`123/123` tests — 18 unit / 81 tests, 6 worker / 42 tests), Biome `144` files / `0` errors/warnings, 3 `tsc` projects `0` errors.
- `build`: Worker & client built cleanly (`vite build`).
- Local Playwright E2E: journeys `1, 2, 3, 4, 6, 7` passed (`0` severe `axe-core` WCAG AA violations in Light & Dark, `24–25` total `/api/`+`/agents/` calls, isolated contexts + Reset Demo verified). Journey `5` (`POST /api/kb/search`) requires remote Vectorize (run post-deploy against `workers.dev`).

## Active Secrets, Prod Prereqs & Auto-CD
- **GitHub Actions Auto-CD (Active on `main`):** `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are configured — every push to `main` runs `verify` → remote D1 migrations (`0001`–`0004`) → `cloudflare/wrangler-action@v4` deploy via [`.github/workflows/ci.yml`](../.github/workflows/ci.yml).
- **Worker secrets:** `SESSION_SECRET` (Plan 009, fail-closed in prod), `GEMINI_API_KEY`, and Langfuse tracing (`LANGFUSE_*`) are active; `WEB_SEARCH_API_KEY` remains optional for Web Research.
- **Cloudflare Storage Prereqs (Applied):** Vectorize `workspace_id` string metadata indexes active on `kb-docs` and `kb-memories`; R2 lifecycle rule `expire-demo-workspaces` (`workspaces/`, `4` days = `96h`) active on `agentic-executive-kb`.
- **Optional Dashboard-Only Layer 3 Controls:** AI Gateway (`agentic-executive-gw`) sliding rate-limit `30 req / 60s` + Langfuse Hobby 2 free alerts (`Billable units > 40,000`, `Observations > 300 / 1 day`).

## Standing Context (Read Only When Needed)
- Architecture: [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) · Design & i18n: [`docs/DESIGN.md`](./DESIGN.md) · Invariants: [`docs/INVARIANTS.md`](./INVARIANTS.md) · Rules: [`AGENTS.md`](../AGENTS.md)
