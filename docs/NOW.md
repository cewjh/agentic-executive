# NOW — Current Workspace State

- **Last updated:** 2026-12-29
- **Current milestone:** **Plan `011` (Scheduled Automations & Executive Inbox) COMPLETE locally** *(ready to push to `main` for auto-CD remote D1 migration `0005` + Worker deploy)* — Adds unified prompt-driven automations (`read_only` / `read_write`), D1 migration `0005`, pure IANA/DST/cron scheduler, `WorkspaceHubAgent` DO (one-shot alarms + hibernatable WS badges), 2-step `ScheduledJobWorkflow`, 3 chat tools (`19` total active tools) + `<turn_context>` prefix-cache hygiene, `SchedulePreviewCard`, and Left Rail `Inbox` + `Automations` surfaces.

## Completed Roadmap (Archived)
1. **003:** [`003-scaffold-and-foundation.md`](./plans/archive/003-scaffold-and-foundation.md) — Scaffold, `src/shared/`, D1+FTS5, R2, Vectorize, AI Gateway, CI (`PASS`).
2. **004:** [`004-workspace-hub-and-marketplace.md`](./plans/archive/004-workspace-hub-and-marketplace.md) — OKLCH shell, `LocaleProvider`, Marketplace, Workspace CRUD/Kanban/Team (`PASS`).
3. **005:** [`005-knowledge-hub-and-workflows.md`](./plans/archive/005-knowledge-hub-and-workflows.md) — R2, `KnowledgeIngestWorkflow`+SSE, `embeddinggemma-2` RRF, 4-step conflicts, KB UI (`PASS`).
4. **006:** [`006-agent-core-hitl-and-genui.md`](./plans/archive/006-agent-core-hitl-and-genui.md) — `ExecutiveChatAgent` DO, R2 attachments, Tier 0–3 HITL, Executive Chat UI (`PASS`).
5. **007:** [`007-observability-evals-and-live-ship.md`](./plans/archive/007-observability-evals-and-live-ship.md) — Langfuse v6 (`BasicTracerProvider`), golden evals (`30/30`), Playwright+`axe-core` (`PASS`).
6. **008:** [`008-agentic-rag-manifest-and-summaries.md`](./plans/archive/008-agentic-rag-manifest-and-summaries.md) — Migration `0002` (`kb_documents.summary`), async summarizer, zero-zombie manifest (`PASS`).
7. **009:** [`009-demo-isolation-rate-limits-and-security.md`](./plans/archive/009-demo-isolation-rate-limits-and-security.md) — Migration `0004` (`workspace_id`), `__Host-ae_ws`, rate limits/quotas, 96h reaper (`PASS`).
8. **010:** [`010-hitl-bulk-approvals-and-agent-reliability.md`](./plans/archive/010-hitl-bulk-approvals-and-agent-reliability.md) — `BulkApprovalBar`, `workspace_bulk_create_members`, heterogeneous task updates, `memberSummary`, ERROR spans (`PASS`).
9. **011:** [`011-scheduled-automations-and-inbox.md`](./plans/archive/011-scheduled-automations-and-inbox.md) — Migration `0005`, `WorkspaceHubAgent` DO (`v2`), `ScheduledJobWorkflow`, `Inbox` & `Automations` surfaces, 3 chat tools (`PASS`).

## Verified Baselines
- `verify:fast`: `28/28` test files (`174/174` tests — 21 unit, 7 worker), Biome `161` files / `0` errors/warnings, 3 `tsc` projects `0` errors, TR/EN Paraglide parity (`584` keys).
- `build`: Worker (`1.40s`) & client (`2.42s`) built cleanly (`vite build`).
- Blind Reviewer: Checkpoints 1 (`WP1+WP2`), 2 (`WP3`), and 3 (`WP4+WP5` Final Release Audit) all **`VERDICT: PASS`**.
- Local Playwright E2E: journeys `1, 2, 3, 4, 6, 7` passed (`39` sharedContext reqs) and journeys `1, 8` passed (`16` sharedContext reqs after echo/StrictMode fixes, down from `66`; `0` critical/serious `axe-core` WCAG AA violations on Chat, Inbox & Automations in Light & Dark). Journey `5` (`POST /api/kb/search`) requires remote Vectorize (run post-deploy against `workers.dev`).

## Active Secrets, Prod Prereqs & Auto-CD
- **GitHub Actions Auto-CD (Active on `main`):** `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are configured — every push to `main` runs `verify` → remote D1 migrations (`0001`–`0005`) → `cloudflare/wrangler-action@v4` deploy via [`.github/workflows/ci.yml`](../.github/workflows/ci.yml).
- **Worker secrets:** `SESSION_SECRET` (Plan 009, fail-closed in prod), `GEMINI_API_KEY`, and Langfuse tracing (`LANGFUSE_*`) are active; `WEB_SEARCH_API_KEY` remains optional for Web Research.
- **Cloudflare Storage Prereqs (Applied):** Vectorize `workspace_id` string metadata indexes active on `kb-docs` and `kb-memories`; R2 lifecycle rule `expire-demo-workspaces` (`workspaces/`, `4` days = `96h`) active on `agentic-executive-kb`.
- **Optional Dashboard-Only Layer 3 Controls:** AI Gateway (`agentic-executive-gw`) sliding rate-limit `30 req / 60s` + Langfuse Hobby 2 free alerts (`Billable units > 40,000`, `Observations > 300 / 1 day`).

## Standing Context (Read Only When Needed)
- Architecture: [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) · Design & i18n: [`docs/DESIGN.md`](./DESIGN.md) · Invariants: [`docs/INVARIANTS.md`](./INVARIANTS.md) · Rules: [`AGENTS.md`](../AGENTS.md)
