# NOW — Current Workspace State

- **Last updated:** 2026-12-31
- **Current milestone:** **Plan `013` (Harness Decision Brief Sync) COMPLETE** — `AGENTS.md` §3, `plan-feature`, and `orchestrate-work` synced with the global `repo-harness` templates: every architecture/technology (and costly, hard-to-reverse, data/security/visible-behavior) decision goes to the user as a **Decision Brief**; **Ruled Out** holds only user-rejected/deferred or hard-constraint-breaking options; Implementers stop and report when an approved decision cannot be carried out. Plan `012` is live on `main`.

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
10. **012:** [`012-scheduling-reliability-and-client-refetch.md`](./plans/archive/012-scheduling-reliability-and-client-refetch.md) — Server-side `delayMinutes`/`localDateTime` resolution, `.describe()` hints (`read_only` default, `humanSchedule` reporting), `STREAM_INTERRUPTED`, coalesced chat refresh (`PASS`).
11. **013:** [`013-harness-decision-brief-sync.md`](./plans/archive/013-harness-decision-brief-sync.md) — Decision Brief approval protocol, narrowed Ruled Out, Implementer stop-and-report rule (docs-only, Blind Reviewer `PASS`).

## Verified Baselines
- `verify:fast`: `29/29` test files (`189/189` tests — 22 unit, 7 worker), Biome `163` files / `0` errors/warnings, 3 `tsc` projects `0` errors, TR/EN Paraglide parity (`585` keys).
- `build`: Worker (`2.44s`) & client (`3.57s`) built cleanly (`vite build`).
- Blind Reviewer: Plan 012 WP1 (`22fb228`) and WP2 (`f35521b`, post-fix re-review) both **`VERDICT: PASS`**.
- Local Playwright E2E: journeys `1, 2, 3, 4, 6` passed (`34` sharedContext reqs), `1, 7` passed (`39` sharedContext reqs), and `1, 8` passed (`23` sharedContext reqs; `0` critical/serious `axe-core` WCAG AA violations on Chat, Inbox & Automations in Light & Dark). Journey `5` (`POST /api/kb/search`) requires remote Vectorize (run post-deploy against `workers.dev`).

## Active Secrets, Prod Prereqs & Auto-CD
- **GitHub Actions Auto-CD (Active on `main`):** `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are configured — every push to `main` runs `verify` → remote D1 migrations (`0001`–`0005`) → `cloudflare/wrangler-action@v4` deploy via [`.github/workflows/ci.yml`](../.github/workflows/ci.yml).
- **Worker secrets:** `SESSION_SECRET` (Plan 009, fail-closed in prod), `GEMINI_API_KEY`, and Langfuse tracing (`LANGFUSE_*`) are active; `WEB_SEARCH_API_KEY` remains optional for Web Research.
- **Cloudflare Storage Prereqs (Applied):** Vectorize `workspace_id` string metadata indexes active on `kb-docs` and `kb-memories`; R2 lifecycle rule `expire-demo-workspaces` (`workspaces/`, `4` days = `96h`) active on `agentic-executive-kb`.
- **Optional Dashboard-Only Layer 3 Controls:** AI Gateway (`agentic-executive-gw`) sliding rate-limit `30 req / 60s` + Langfuse Hobby 2 free alerts (`Billable units > 40,000`, `Observations > 300 / 1 day`).

## Standing Context (Read Only When Needed)
- Architecture: [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) · Design & i18n: [`docs/DESIGN.md`](./DESIGN.md) · Invariants: [`docs/INVARIANTS.md`](./INVARIANTS.md) · Rules: [`AGENTS.md`](../AGENTS.md)
