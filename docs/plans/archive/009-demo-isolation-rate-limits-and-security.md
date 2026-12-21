# Plan 009: Auth-Free Demo Workspace Isolation, Multi-Layer Rate Limiting & Security Hardening

## 1. Objective & Explicit Non-Goals
- **Goal:** Isolate every anonymous demo visitor's data, chat threads, attachments, Knowledge Hub corpus, and plugin toggles into a private 96-hour ephemeral workspace without login friction, while protecting all Free Tier Cloudflare, Gemini, and Langfuse quotas with deterministic multi-layer rate limiting, per-workspace hard caps, CSWSH/IDOR security hardening, automated TTL cleanup, and minimal anti-slop UI status cues.
- **Explicit Non-Goals (Out of Scope for Plan 009):**
  - No user accounts, OAuth, passwords, email login, or persistent cross-device sync (this is a zero-login public demo).
  - No Cloudflare KV usage (Free Tier 1,000 writes/day is a trivial DoS vector and KV is eventually consistent; use stateless HMAC-SHA256 cookies + Workers `ratelimits` + D1/DO SQLite).
  - No Cloudflare Turnstile in Phase 1 (deferred to Phase 2 only if bot-farm abuse appears; `/api/session` stays cleanly extensible for Turnstile `siteverify`).
  - No Cloudflare WAF Zone rules (unavailable on `*.workers.dev`; requires a Custom Domain on a Cloudflare Zone).
  - No Cloudflare AI Gateway Guardrails (`llama-guard-3-8b` breaks streaming UX and consumes 44,003 Neurons/M input tokens) and no Langfuse AI Gateway proxy (avoids double-proxying behind Cloudflare AI Gateway).
  - No client-side IndexedDB/OPFS/SQLite-WASM rewrite (server-side AI agent tools, Workflows, Vectorize, R2, and deterministic HITL stay on the Worker).
  - No new npm runtime dependencies (uses built-in Web Crypto `crypto.subtle`, Hono 4 `hono/cookie` + `hono/body-limit` + `hono/secure-headers`, and Cloudflare `ratelimits` bindings).

## 2. Environment & Locked Decisions
- **Runtime & Stack:** Single Cloudflare Worker (`compatibility_date: "2026-12-18"`), Hono 4, `agents@0.37.1`, `@cloudflare/ai-chat@0.13.0`, D1 (+ FTS5), Vectorize v2 (`kb-docs`, `kb-memories`), R2 (`agentic-executive-kb`), Cloudflare Workflows (`KnowledgeIngestWorkflow`), AI Gateway (`agentic-executive-gw`), Langfuse JS v6 (`BasicTracerProvider`), React 19 + Vite, Paraglide JS v3.5.1 (TR/EN), Vitest 5 + `@cloudflare/vitest-plugin`, Biome.
- **Anonymous Workspace Identity (Stateless HMAC-SHA256 Signed Cookie):**
  - **Workspace ID format:** `ws` + 24 lowercase hex characters (`/^ws[0-9a-f]{24}$/`, 26 bytes, hyphen-free so SQLite FTS5 `unicode61` indexes `workspace_id` as a single atomic token and Vectorize string metadata stays well under the 64 UTF-8 byte cap).
  - **Cookie attributes:** `__Host-ae_ws` over HTTPS (`httpOnly: true`, `secure: true`, `sameSite: "Lax"`, `path: "/"`, `maxAge: 96 * 3600`); automatic localhost fallback `ae_ws` (`secure: false`) when `url.hostname === "localhost" || url.hostname === "127.0.0.1"`. The `__Host-` prefix isolates this Worker from sibling `*.<account>.workers.dev` subdomains (which are treated as same-site under the Mozilla PSL Private section).
  - **Signing:** HMAC-SHA256 via `hono/cookie` (`setSignedCookie` / `getSignedCookie`) or Web Crypto `crypto.subtle` using `env.SESSION_SECRET`.
    - Production (`ENVIRONMENT === "production"`): **fail-closed** (`503 session_misconfigured`) if `SESSION_SECRET` is unset or empty.
    - Non-production (local dev / Vitest): falls back to a deterministic dev secret (`"dev-insecure-local-session-secret"`).
  - Never trust client-supplied `X-Workspace-Id` headers or `localStorage` UUIDs for authorization.
  - **Explicit session bootstrap:**
    - `GET /api/session`: verifies an existing signed cookie (throttling `last_active_at` + `expires_at` D1 updates to at most once every 5 minutes to protect D1's 100k writes/day cap) **OR** rate-limits (`RL_SESSION`: `5 / 60s` per IP), mints a fresh `workspaceId`, lazily seeds demo Workspace Hub rows in a single `DB.batch()`, sets the signed cookie, and returns `SessionInfo`.
    - `POST /api/session/reset`: rate-limited (`RL_SESSION`), purges the caller's current workspace (D1 + Vectorize + R2 + optional known thread DO destruction), mints a fresh workspace, seeds it in a single `DB.batch()`, rotates the signed cookie, and returns the new `SessionInfo`.
    - All other `/api/*` routes (except `/api/health` and `/api/session*`) **require** a valid signed cookie (returning `401 { ok: false, error: "session_required" }` if missing or tampered), preventing parallel first-load requests from minting duplicate workspaces.
- **Locked Quota, TTL & Cap Constants (`src/shared/constants.ts`):**
  - `WORKSPACE_TTL_HOURS = 96` (4 days)
  - `WORKSPACE_TOUCH_INTERVAL_MS = 5 * 60 * 1000` (5-minute throttle on `last_active_at` D1 updates)
  - `MAX_DAILY_CHAT_TURNS = 50` (per workspace per UTC day `YYYY-MM-DD`, enforced atomically across all threads of that workspace via D1 `workspace_usage`)
  - `MAX_DAILY_KB_UPLOADS = 5` (per workspace per UTC day)
  - `MAX_WORKSPACE_KB_DOCS = 5` (active + `indexing` documents per workspace; covers both KB UI uploads and `kb_ingest_attachment` from chat)
  - `MAX_DOC_CHUNKS = 30` (max chunks indexed per document in `KnowledgeIngestWorkflow` to guard Vectorize Free Tier's 6,510-vector ceiling at 768d)
  - `MAX_KB_TEXT_PDF_BYTES = 4 * 1024 * 1024` and `MAX_KB_RICH_BYTES = 4 * 1024 * 1024` (unified 4 MiB demo cap across KB uploads and chat attachments so `bodyLimit(5 MiB)` catches oversized multipart cleanly)
  - `MAX_WORKSPACE_KB_MEMORIES = 25` (active + `pending_conflict` memories per workspace; covers both KB UI text add and chat `kb_save_memory`)
  - `MAX_WORKSPACE_TASKS = 50` (active tasks per workspace)
  - `MAX_WORKSPACE_USERS = 15` (active team members per workspace)
  - `MAX_WORKSPACE_THREADS = 5` (client + server validation)
  - `MAX_CHAT_MESSAGE_CHARS = 4000`
  - `MAX_ATTACHMENTS_PER_TURN = 3`
  - `MAX_AGENT_STEPS = 12` (reduced from `50` so a single runaway turn cannot burn 10% of Gemini Free Tier's 500 RPD)
  - `GLOBAL_MAX_ACTIVE_VECTORS = 5500` (~85% safety fuse for Vectorize Free Tier's 5M stored dims = 6,510 vectors at 768d)
- **3-Layer Rate Limiting Architecture:**
  - **Layer 1 — Cloudflare Workers `ratelimits` Binding (GA, `$0`, per-colo burst shield in `wrangler.jsonc`):**
    - `RL_API` (`namespace_id: "1001"`): `60 / 60s` keyed by `ip:<ip>` on `/api/*` (excluding `/api/health`)
    - `RL_SESSION` (`namespace_id: "1002"`): `5 / 60s` keyed by `ip:<ip>` on new workspace minting (`GET /api/session` when creating new, `POST /api/session/reset`)
    - `RL_CHAT_WS` (`namespace_id: "1003"`): `2 / 10s` keyed by `ws:<workspaceId>` inside `ExecutiveChatAgent.onChatMessage()` (soft 10-second retry window)
    - `RL_CHAT_IP` (`namespace_id: "1004"`): `12 / 60s` keyed by `ip:<ip>` inside `ExecutiveChatAgent.onChatMessage()` (blocks cookie-clearing scripts while allowing ~2 people on shared Wi-Fi/NAT)
    - `RL_UPLOAD_WS` (`namespace_id: "1005"`): `2 / 60s` keyed by `ws:<workspaceId>` on KB uploads and `kb_ingest_attachment`
    - `RL_UPLOAD_IP` (`namespace_id: "1006"`): `4 / 60s` keyed by `ip:<ip>` on KB uploads and `kb_ingest_attachment`
    - WebSocket enforcement: inside `ExecutiveChatAgent`, capture `x-client-ip` (injected by the `onBeforeConnect` guard from `cf-connecting-ip`) in `onConnect(connection, ctx)` and check `RL_CHAT_WS` + `RL_CHAT_IP` + daily quota **only on new user turns** (never on tool-approval continuation frames), **before** starting Langfuse OTel spans or calling `streamText()`. Never throw `APICallError` on quota/rate-limit rejection (prevents `AIChatAgent` durable recovery retry loops); emit a transient `data-limit` stream part and sync updated quota in `this.setState(...)`.
  - **Layer 2 — Atomic Per-Workspace Daily Quota (`workspace_usage` D1 table):**
    - Single atomic SQLite upsert (`INSERT INTO workspace_usage ... ON CONFLICT(workspace_id, day) DO UPDATE SET chat_turns = chat_turns + 1 WHERE chat_turns < ? RETURNING chat_turns`) enforces the `50/day` chat limit (and `5/day` KB upload limit) across **all** threads of a workspace with strict consistency, no extra Durable Object class, and `< 500` D1 writes/day globally (`< 0.5%` of D1 Free Tier).
  - **Layer 3 — Cloudflare AI Gateway Global Circuit Breaker + Langfuse Alerts (Dashboard / Ops config):**
    - Global sliding rate limit on `agentic-executive-gw` (`30 req / 60s`) protecting combined Gemini 500 RPD + Workers AI 10k Neurons/day across all visitors.
    - 2 free Langfuse Hobby alerts (`Billable units > 40,000`, `Observations > 300 / 1d`).
- **Vectorize v2 Tenant Isolation (Invariant #2 Compliant):**
  - Do **not** use Vectorize `namespace` (1,000/index Free Tier cap with no `deleteNamespace()` API).
  - Use a string metadata index `workspace_id` (`<= 64` bytes) created on both `kb-docs` and `kb-memories` via `wrangler vectorize create-metadata-index` **before** upserting scoped vectors.
  - Every `upsert` writes `metadata: { workspace_id: workspaceId }`.
  - Every `query` passes `filter: { workspace_id: workspaceId }` (mandatory tenant security boundary, not a semantic/category hard filter — Invariant #2 stays intact). D1 hydration still enforces `WHERE workspace_id = ? AND id IN (...) AND status = 'active'` for 0ms zero-zombie consistency.
- **WebSocket & HTTP Security Hardening:**
  - `routeAgentRequest` **must** configure both `onBeforeConnect` and `onBeforeRequest`:
    1. Reject any `route.className !== "ExecutiveChatAgent"` (`404`).
    2. On WebSocket upgrades (`Upgrade: websocket`), enforce CSWSH protection: exact `Origin === expectedOrigin` (reject missing, `null`, or mismatched with `403`), and if `Sec-Fetch-Site` is present require `Sec-Fetch-Site === "same-origin"`.
    3. Verify HMAC-SHA256 signed `__Host-ae_ws` (or dev `ae_ws`) cookie (`401` if invalid/missing).
    4. Enforce `route.name.startsWith(`${workspaceId}--`)` and validate thread segment (`/^[a-zA-Z0-9_-]{1,48}$/`); block `"default-thread"` and cross-workspace names with `403`.
    5. Strip spoofable client headers (`x-verified-workspace-id`, `x-client-ip`) and inject server-verified values on the forwarded `Request`.
  - Hono middleware on `/api/*` **only** (never on `/agents/*` WebSocket upgrades because Workers WS upgrade response headers are immutable):
    - `secureHeaders()`
    - Route-scoped `bodyLimit()`: `64 KiB` on JSON `/api/*` routes, `5 MiB` on `/api/kb/documents` and `/api/chat/attachments` multipart routes.
    - Origin/Same-Origin check on mutating `/api/*` requests (`POST`/`PATCH`/`DELETE`) when an `Origin` header is present (reject cross-origin mutations with `403`).
  - R2 key scoping & IDOR elimination:
    - KB docs: `workspaces/${workspaceId}/kb-docs/${docId}/${safeName}`
    - Chat attachments: `workspaces/${workspaceId}/chat-attachments/${threadId}/${fileId}`
    - Every doc/attachment `GET`/`POST`/`DELETE` derives `workspaceId` exclusively from the verified cookie and verifies ownership.
    - `GET /api/kb/ingest/:workflowId/events` verifies a matching `kb_documents` row with `workflow_id = ? AND workspace_id = ?` before subscribing to the Workflow SSE stream.
- **Automated TTL Cleanup (96 Hours, `$0`):**
  - **R2 Object Lifecycle Rule:** `--expire-days 4` on prefix `workspaces/` (zero Class A/B cost).
  - **Scheduled Cron Trigger (`"triggers": { "crons": ["0 */6 * * *"] }`):** Export `{ fetch: app.fetch, scheduled: handleScheduledCleanup }` from `src/worker/index.ts`. Reaps up to `LIMIT 25` expired workspaces (`expires_at < nowIso`) per run (staying under Free 10 ms CPU & 50 subrequests): deletes Vectorize IDs (`kb-docs`, `kb-memories`), deletes R2 keys (`KB_BUCKET.delete(keys)`), and deletes D1 rows (including FTS5 `_v2` rows) in `DB.batch()`. Also checks total active chunk + memory vector count against `GLOBAL_MAX_ACTIVE_VECTORS` (`5500`) and performs LRU eviction of oldest inactive workspaces (`last_active_at ASC`) when exceeded.
  - **DO Self-Destruct Alarm:** `ExecutiveChatAgent` schedules `this.schedule(96 * 3600, "expireSession", {})` (refreshed lazily only when remaining TTL < 48h) and `expireSession()` calls `await this.destroy()`, reclaiming DO SQLite storage and clearing alarms.
- **Minimal Anti-Slop Frontend UX (Nordic Slate / Obsidian Command, Paraglide TR/EN):**
  - `App.tsx`: Bootstrap `GET /api/session` **before** firing parallel `fetchPlugins` / `refreshWorkspace` / `refreshKb` calls and before mounting `ExecutiveChatView` (eliminates first-visit cookie race condition). Store `SessionInfo` in React state and refresh quota after chat turns, uploads, and resets.
  - `LeftRail.tsx` footer (above Language/Theme): 1-line hairline-separated row showing `Demo · 96s` / `Demo · 96h` (tooltip explaining the 96-hour browser-scoped ephemeral sandbox) + compact Reset icon button (`ArrowCounterClockwise`) -> confirms via existing `AlertDialog` -> calls `POST /api/session/reset`, clears scoped thread `localStorage`, and reloads clean sandbox.
  - `Composer.tsx`: compact `font-mono tabular-nums text-[12px]` counter (`12/50`, `--ink-muted` default, `--status-warn` at `>= 80%`, `--status-danger` at `50/50`) + single-line hairline banner above composer when burst-limited (live countdown in seconds, e.g. `10 sn`) or daily/global quota reached (disables sending while keeping conversation history readable). Enforce `maxLength={4000}` and max `3` attachments per turn.
  - `UploadDropzone.tsx` & `MemoriesTab.tsx`: subtle `X / 5` docs (with `4 MB` max hint) and `X / 25` memories indicators using existing typography; disable input cleanly with localized message when cap is reached.
  - Zero welcome popups, zero full-width marketing banners, zero emoji, zero large progress bars, full WCAG AA Light/Dark contrast and `12px` font floor (Invariant #15).

## 3. Ruled Out (Do Not Re-Propose)
- **Cloudflare KV for sessions/rate limits:** Free Tier caps at 1,000 writes/day (trivial DoS) and is eventually consistent.
- **Vectorize `namespace` per visitor:** Free Tier caps at 1,000 namespaces/index with no `deleteNamespace()` API; string metadata index `workspace_id` has no 1,000-tenant cap.
- **Client-side IndexedDB/OPFS/SQLite-WASM for app state:** Incompatible with server-side AI agent tools, Workflows, Vectorize, R2, and deterministic server HITL.
- **Cloudflare WAF / Zone Rate Limiting on `*.workers.dev`:** Unsupported on the Cloudflare-managed `workers.dev` zone.
- **Cloudflare AI Gateway Guardrails (`llama-guard-3-8b`):** Breaks streaming and drains Workers AI 10k Neurons/day Free allowance.
- **Langfuse AI Gateway proxy:** Unnecessary double-proxy on top of Cloudflare AI Gateway.
- **Second Durable Object class for quotas (`WorkspaceQuotaDO`):** Unnecessary DO migration & RPC hop overhead when atomic D1 `workspace_usage` uses `< 0.5%` of Free Tier daily writes.
- **`secureHeaders()` / header-mutating middleware on `/agents/*`:** Throws on immutable Cloudflare Workers WebSocket upgrade response headers.
- **Per-message Turnstile challenges:** High UX friction; Turnstile remains an optional Phase 2 enhancement on workspace provisioning only.

## 4. Strict File Scope
- **Create:**
  - `migrations/0004_workspace_isolation.sql`
  - `src/worker/security/session.ts`
  - `src/worker/security/session.test.ts`
  - `src/worker/security/rate-limit.ts`
  - `src/worker/security/rate-limit.test.ts`
  - `src/worker/security/guards.ts`
  - `src/worker/security/guards.test.ts`
  - `src/worker/routes/session.ts`
  - `src/worker/cleanup/reaper.ts`
  - `tests/worker/isolation-and-limits.worker.test.ts`
- **Modify:**
  - `wrangler.jsonc` (add `ratelimits` bindings `RL_API`, `RL_SESSION`, `RL_CHAT_WS`, `RL_CHAT_IP`, `RL_UPLOAD_WS`, `RL_UPLOAD_IP` and `triggers.crons: ["0 */6 * * *"]`)
  - `src/worker/env.ts` (add `SESSION_SECRET?: string` and optional `RateLimit` bindings)
  - `.dev.vars.example` (document optional `SESSION_SECRET` for local dev / required in prod)
  - `src/shared/constants.ts` (add demo quota/TTL/cap constants, set `MAX_AGENT_STEPS = 12`, `MAX_KB_TEXT_PDF_BYTES = 4 * 1024 * 1024`)
  - `src/shared/types.ts` (add `WorkspaceQuota`, `WorkspaceLimits`, `SessionInfo`, `ChatLimitNotice`; extend `ExecutiveAgentState` with optional `quota?: WorkspaceQuota`)
  - `src/shared/schemas.ts` (add `SessionInfoSchema`, `ResetSessionInputSchema`; tighten `ChatBodyOptionsSchema.attachments` max to `3`)
  - `src/worker/db/seed.ts` (parameterize `seedDemoData(db, workspaceId, now)` with workspace-scoped IDs and `workspace_plugins`)
  - `src/worker/db/queries.ts` (scope `countUsers` / `countAllUsers` by `workspaceId`; add `workspace_usage` atomic reserve & read helpers)
  - `src/plugins/contract.ts`, `src/plugins/registry.ts`, `src/plugins/workspace-hub/index.ts`, `src/plugins/knowledge-hub/index.ts` (add required `workspaceId` to `PluginContext` and switch registry to `workspace_plugins`)
  - `src/worker/workspace/service.ts` (scope all queries, counters `task_key:${workspaceId}`, audit/undo, and enforce `MAX_WORKSPACE_TASKS` / `MAX_WORKSPACE_USERS`)
  - `src/worker/kb/service.ts`, `src/worker/kb/retrieval.ts`, `src/worker/kb/conflicts.ts`, `src/worker/kb/manifest.ts`, `src/worker/workflows/kb-ingest-workflow.ts` (scope all D1 queries, FTS5 `_v2` tables, Vectorize `metadata: { workspace_id }` + `filter: { workspace_id }`, R2 keys `workspaces/${workspaceId}/...`, enforce `MAX_WORKSPACE_KB_DOCS`, `MAX_DOC_CHUNKS`, `MAX_WORKSPACE_KB_MEMORIES`, `MAX_DAILY_KB_UPLOADS`, and `GLOBAL_MAX_ACTIVE_VECTORS`)
  - `src/worker/routes/workspace.ts`, `src/worker/routes/kb.ts`, `src/worker/routes/plugins.ts`, `src/worker/routes/chat-attachments.ts` (read verified `workspaceId` from Hono context, enforce upload rate limits, disable/scope `/api/workspace/seed` in prod, enforce attachment IDOR checks and KB SSE workflow ownership)
  - `src/worker/agent/executive-chat-agent.ts`, `src/worker/agent/hitl-policy.ts`, `src/worker/agent/history-hygiene.ts`, `src/worker/agent/tools/workspace-tools.ts`, `src/worker/agent/tools/kb-tools.ts` (parse `workspaceId` & `threadId` from DO room name `${workspaceId}--${threadId}`, capture `clientIp` on `onConnect`, enforce Layer 1 `RL_CHAT_WS`/`RL_CHAT_IP` + Layer 2 `workspace_usage` + `MAX_CHAT_MESSAGE_CHARS` before Langfuse/`streamText`, schedule 96h `expireSession` self-destruct alarm, scope HITL/attachments/tools to `workspaceId`)
  - `src/worker/index.ts` (wire `secureHeaders`, `bodyLimit`, `Origin` guard, `RL_API`, `sessionMiddleware`, `/api/session`, hardened `routeAgentRequest` with `onBeforeConnect` + `onBeforeRequest`, and `export default { fetch: app.fetch, scheduled: handleScheduledCleanup }`)
  - `src/client/lib/api.ts` (extend `ApiError` with optional `retryAfterSec`, add `fetchSession` and `resetSession`)
  - `src/client/App.tsx`, `src/client/components/shell/AppShell.tsx`, `src/client/components/shell/LeftRail.tsx`, `src/client/features/chat/ExecutiveChatView.tsx`, `src/client/features/chat/Composer.tsx`, `src/client/features/knowledge/KnowledgeHubView.tsx`, `src/client/features/knowledge/DocumentsTab.tsx`, `src/client/features/knowledge/UploadDropzone.tsx`, `src/client/features/knowledge/MemoriesTab.tsx` (session bootstrap, scoped DO room name `${workspaceId}--${threadId}`, reset dialog, minimal quota/burst UX)
  - `messages/en.json`, `messages/tr.json` (bilingual TR/EN Paraglide strings for session/reset/quota/rate-limit/cap messages)
  - `tests/worker/agent-hitl.worker.test.ts`, `tests/worker/health-and-db.worker.test.ts`, `tests/worker/kb-lifecycle.worker.test.ts`, `tests/worker/workspace-and-plugins.worker.test.ts`, `tests/e2e/executive.spec.ts` (apply `0004` migration in `beforeAll`, pass `workspaceId` / session cookie, add E2E isolation & reset coverage)
- **Reference Only (Do Not Edit):**
  - `migrations/0001_initial_schema.sql`, `migrations/0002_kb_document_summary.sql`, `migrations/0003_task_key_counter.sql`
  - `src/worker/llm/router.ts`, `src/worker/observability/langfuse.ts`, `src/worker/kb/embeddings.ts`
  - `docs/INVARIANTS.md`, `docs/ARCHITECTURE.md`, `docs/DESIGN.md`
- **Do Not Touch:**
  - `package.json` (no new dependencies), `.github/workflows/ci.yml`, `biome.json`, `vite.config.ts`

## 5. Exact Contracts, Schemas & Symbols

### 5.1 Migration: `migrations/0004_workspace_isolation.sql`
```sql
-- 0004_workspace_isolation.sql
-- Expand-contract migration: ephemeral anonymous workspace isolation,
-- per-workspace plugin state, atomic daily usage quotas, and workspace-scoped FTS5 v2 (Invariant #10).
-- Note: installed_plugins and legacy FTS5 tables are preserved for safe rollout compatibility.

PRAGMA defer_foreign_keys = ON;

CREATE TABLE IF NOT EXISTS workspaces (
	id TEXT PRIMARY KEY,
	created_at TEXT NOT NULL,
	last_active_at TEXT NOT NULL,
	expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_workspaces_expires_at ON workspaces(expires_at);
CREATE INDEX IF NOT EXISTS idx_workspaces_last_active ON workspaces(last_active_at);

CREATE TABLE IF NOT EXISTS workspace_plugins (
	workspace_id TEXT NOT NULL,
	id TEXT NOT NULL CHECK (id IN ('workspace-hub', 'knowledge-hub', 'web-research')),
	enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
	config_json TEXT NOT NULL DEFAULT '{}',
	updated_at TEXT NOT NULL,
	PRIMARY KEY (workspace_id, id)
);
CREATE INDEX IF NOT EXISTS idx_workspace_plugins_ws ON workspace_plugins(workspace_id);

CREATE TABLE IF NOT EXISTS workspace_usage (
	workspace_id TEXT NOT NULL,
	day TEXT NOT NULL,
	chat_turns INTEGER NOT NULL DEFAULT 0,
	kb_uploads INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (workspace_id, day)
);
CREATE INDEX IF NOT EXISTS idx_workspace_usage_day ON workspace_usage(day);

-- Recreate users with composite UNIQUE(workspace_id, email)
CREATE TABLE IF NOT EXISTS users_v2 (
	id TEXT PRIMARY KEY,
	workspace_id TEXT NOT NULL DEFAULT 'legacy',
	name TEXT NOT NULL,
	email TEXT NOT NULL,
	role TEXT NOT NULL,
	department TEXT NOT NULL,
	weekly_capacity_hours REAL NOT NULL DEFAULT 40,
	avatar_initials TEXT NOT NULL,
	status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived', 'deleted')),
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	UNIQUE (workspace_id, email)
);
INSERT OR IGNORE INTO users_v2 (id, workspace_id, name, email, role, department, weekly_capacity_hours, avatar_initials, status, created_at, updated_at)
SELECT id, 'legacy', name, email, role, department, weekly_capacity_hours, avatar_initials, status, created_at, updated_at FROM users;
DROP TABLE users;
ALTER TABLE users_v2 RENAME TO users;
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);
CREATE INDEX IF NOT EXISTS idx_users_ws_status ON users(workspace_id, status);

-- Recreate tasks with composite UNIQUE(workspace_id, key)
CREATE TABLE IF NOT EXISTS tasks_v2 (
	id TEXT PRIMARY KEY,
	workspace_id TEXT NOT NULL DEFAULT 'legacy',
	key TEXT NOT NULL,
	title TEXT NOT NULL,
	description TEXT NOT NULL DEFAULT '',
	status TEXT NOT NULL CHECK (status IN ('backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled')),
	priority TEXT NOT NULL CHECK (priority IN ('p0', 'p1', 'p2', 'p3')),
	assignee_id TEXT REFERENCES users(id),
	estimated_hours REAL NOT NULL DEFAULT 4,
	due_date TEXT,
	record_state TEXT NOT NULL DEFAULT 'active' CHECK (record_state IN ('active', 'deleted')),
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	UNIQUE (workspace_id, key)
);
INSERT OR IGNORE INTO tasks_v2 (id, workspace_id, key, title, description, status, priority, assignee_id, estimated_hours, due_date, record_state, created_at, updated_at)
SELECT id, 'legacy', key, title, description, status, priority, assignee_id, estimated_hours, due_date, record_state, created_at, updated_at FROM tasks;
DROP TABLE tasks;
ALTER TABLE tasks_v2 RENAME TO tasks;
CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_due_date ON tasks(due_date);
CREATE INDEX IF NOT EXISTS idx_tasks_record_state ON tasks(record_state);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_state ON tasks(workspace_id, record_state);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_assignee ON tasks(workspace_id, assignee_id);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_status ON tasks(workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_due_date ON tasks(workspace_id, due_date);

-- Expand KB & audit tables with workspace_id
ALTER TABLE kb_documents ADD COLUMN workspace_id TEXT NOT NULL DEFAULT 'legacy';
CREATE INDEX IF NOT EXISTS idx_kb_docs_ws_status_updated ON kb_documents(workspace_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_kb_docs_ws_family ON kb_documents(workspace_id, doc_family_id);
CREATE INDEX IF NOT EXISTS idx_kb_docs_ws_hash ON kb_documents(workspace_id, content_hash);
CREATE INDEX IF NOT EXISTS idx_kb_docs_ws_workflow ON kb_documents(workspace_id, workflow_id);

ALTER TABLE kb_document_chunks ADD COLUMN workspace_id TEXT NOT NULL DEFAULT 'legacy';
CREATE INDEX IF NOT EXISTS idx_kb_chunks_ws_doc ON kb_document_chunks(workspace_id, document_id);
CREATE INDEX IF NOT EXISTS idx_kb_chunks_ws_status ON kb_document_chunks(workspace_id, status);

ALTER TABLE kb_memories ADD COLUMN workspace_id TEXT NOT NULL DEFAULT 'legacy';
CREATE INDEX IF NOT EXISTS idx_kb_memories_ws_status_kind_updated ON kb_memories(workspace_id, status, kind, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_kb_memories_ws_hash ON kb_memories(workspace_id, content_hash);
CREATE INDEX IF NOT EXISTS idx_kb_memories_ws_status ON kb_memories(workspace_id, status);

ALTER TABLE audit_actions ADD COLUMN workspace_id TEXT NOT NULL DEFAULT 'legacy';
CREATE INDEX IF NOT EXISTS idx_audit_ws_entity ON audit_actions(workspace_id, entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_ws_created ON audit_actions(workspace_id, created_at);

-- Workspace-scoped FTS5 v2 tables (workspace_id is hyphen-free atomic token under unicode61)
CREATE VIRTUAL TABLE IF NOT EXISTS kb_document_chunks_fts_v2 USING fts5(
	chunk_id UNINDEXED,
	workspace_id,
	content,
	heading,
	tokenize = 'unicode61'
);

CREATE VIRTUAL TABLE IF NOT EXISTS kb_memories_fts_v2 USING fts5(
	memory_id UNINDEXED,
	workspace_id,
	content,
	tokenize = 'unicode61'
);
```

### 5.2 `wrangler.jsonc` Additions
```jsonc
"ratelimits": [
	{ "name": "RL_API", "namespace_id": "1001", "simple": { "limit": 60, "period": 60 } },
	{ "name": "RL_SESSION", "namespace_id": "1002", "simple": { "limit": 5, "period": 60 } },
	{ "name": "RL_CHAT_WS", "namespace_id": "1003", "simple": { "limit": 2, "period": 10 } },
	{ "name": "RL_CHAT_IP", "namespace_id": "1004", "simple": { "limit": 12, "period": 60 } },
	{ "name": "RL_UPLOAD_WS", "namespace_id": "1005", "simple": { "limit": 2, "period": 60 } },
	{ "name": "RL_UPLOAD_IP", "namespace_id": "1006", "simple": { "limit": 4, "period": 60 } }
],
"triggers": {
	"crons": ["0 */6 * * *"]
}
```
Run `npm run cf-typegen` after editing `wrangler.jsonc` to regenerate `worker-configuration.d.ts`.

### 5.3 Shared Types (`src/shared/types.ts`) & Schemas (`src/shared/schemas.ts`)
```ts
export interface WorkspaceQuota {
	day: string; // YYYY-MM-DD (UTC)
	chatTurnsUsed: number;
	chatTurnsLimit: number;
	kbUploadsUsed: number;
	kbUploadsLimit: number;
	resetAt: string; // ISO UTC midnight of next day
}

export interface WorkspaceLimits {
	ttlHours: number;
	maxKbDocs: number;
	maxDocChunks: number;
	maxKbFileBytes: number;
	maxKbMemories: number;
	maxTasks: number;
	maxUsers: number;
	maxThreads: number;
	maxMessageChars: number;
	maxAttachmentsPerTurn: number;
}

export interface SessionInfo {
	workspaceId: string;
	createdAt: string;
	expiresAt: string;
	quota: WorkspaceQuota;
	limits: WorkspaceLimits;
	isNew?: boolean;
}

export interface ChatLimitNotice {
	code: "RATE_LIMITED" | "DAILY_CHAT_QUOTA_EXCEEDED" | "DEMO_CAPACITY_REACHED" | "MESSAGE_TOO_LONG";
	retryAfterSec?: number;
	resetAt?: string;
	used?: number;
	limit?: number;
}
```
Extend `ExecutiveAgentState` with `quota?: WorkspaceQuota;`. Add `SessionInfoSchema` and `ResetSessionInputSchema` (`threadIds?: string[]`, max `5`) in `src/shared/schemas.ts`, and update `ChatBodyOptionsSchema.attachments` `.max(3)`.

### 5.4 Security & Cleanup Module Signatures
- `src/worker/security/session.ts`:
  - `export const WORKSPACE_ID_RE = /^ws[0-9a-f]{24}$/;`
  - `export function generateWorkspaceId(): string;`
  - `export function getSessionCookieName(requestUrl: string): "__Host-ae_ws" | "ae_ws";`
  - `export function resolveSessionSecret(env: Pick<AppEnv, "ENVIRONMENT" | "SESSION_SECRET">): string | null;`
  - `export function getClientIp(request: Request): string;`
  - `export function parseAgentRoomName(name: string): { workspaceId: string; threadId: string } | null;`
  - `export function buildAgentRoomName(workspaceId: string, threadId: string): string;`
  - `export async function readVerifiedWorkspaceId(c: Context, env: Pick<AppEnv, "ENVIRONMENT" | "SESSION_SECRET">): Promise<string | null>;`
  - `export async function readVerifiedWorkspaceIdFromRequest(req: Request, env: Pick<AppEnv, "ENVIRONMENT" | "SESSION_SECRET">): Promise<string | null>;`
  - `export async function writeSignedWorkspaceCookie(c: Context, env: Pick<AppEnv, "ENVIRONMENT" | "SESSION_SECRET">, workspaceId: string): Promise<void>;`
- `src/worker/security/rate-limit.ts`:
  - `export interface RateLimitCheckResult { allowed: boolean; retryAfterSec?: number; code?: "RATE_LIMITED"; }`
  - `export async function checkRateLimit(binding: RateLimit | undefined, key: string, windowSeconds: 10 | 60): Promise<RateLimitCheckResult>;`
  - `export async function checkChatBurstLimits(env: Pick<AppEnv, "RL_CHAT_WS" | "RL_CHAT_IP">, workspaceId: string, clientIp: string): Promise<RateLimitCheckResult>;`
  - `export async function checkUploadBurstLimits(env: Pick<AppEnv, "RL_UPLOAD_WS" | "RL_UPLOAD_IP">, workspaceId: string, clientIp: string): Promise<RateLimitCheckResult>;`
  - `export function jsonRateLimitResponse(retryAfterSec: number): Response;`
- `src/worker/security/guards.ts`:
  - `export function isSameOrigin(originHeader: string | null, requestUrl: string): boolean;`
  - `export function validateWebSocketOrigin(req: Request): { ok: true } | { ok: false; reason: "missing_origin" | "origin_mismatch" | "cross_site_fetch" };`
  - `export function isSafeSegment(value: string): boolean;`
- `src/worker/cleanup/reaper.ts`:
  - `export async function purgeWorkspace(env: AppEnv, workspaceId: string, options?: { threadIds?: readonly string[] }): Promise<{ deletedDocs: number; deletedMemories: number; deletedVectors: number; deletedR2Keys: number }>;`
  - `export async function handleScheduledCleanup(_controller: ScheduledController, env: AppEnv): Promise<{ reapedExpired: number; reapedLru: number }>;`

### 5.5 Standardized Error Codes
- `session_required` (`401`)
- `session_misconfigured` (`503`)
- `RATE_LIMITED` (`429`, with `Retry-After` header and `retryAfterSec` JSON field)
- `DAILY_CHAT_QUOTA_EXCEEDED` (`429` / stream `data-limit` notice)
- `DAILY_UPLOAD_QUOTA_EXCEEDED` (`429`)
- `WORKSPACE_DOC_LIMIT_REACHED` (`409` or `429`)
- `WORKSPACE_MEMORY_LIMIT_REACHED` (`409` or `429`)
- `WORKSPACE_TASK_LIMIT_REACHED` (`409`)
- `WORKSPACE_USER_LIMIT_REACHED` (`409`)
- `DEMO_CAPACITY_REACHED` (`503` when global active vectors `>= 5500` after LRU attempt or upstream AI Gateway circuit breaker trips)
- `MESSAGE_TOO_LONG` (`400` / stream `data-limit` notice when message exceeds `4000` chars)

### 5.6 One-Time Cloudflare Production Prerequisites (Before Pushing to `main`)
1. **Worker Secret:**
   ```sh
   npx wrangler secret put SESSION_SECRET
   # Generate a 32-byte random secret (e.g. openssl rand -base64 32)
   ```
2. **Vectorize Metadata Indexes (MUST exist before upserting workspace-scoped vectors):**
   ```sh
   npx wrangler vectorize create-metadata-index kb-docs --property-name=workspace_id --type=string
   npx wrangler vectorize create-metadata-index kb-memories --property-name=workspace_id --type=string
   ```
3. **R2 Lifecycle Rule (Free automatic deletion at 96 hours = 4 days):**
   ```sh
   npx wrangler r2 bucket lifecycle add agentic-executive-kb expire-demo-workspaces workspaces/ --expire-days 4
   ```
4. **Cloudflare Dashboard Ops:**
   - **AI Gateway (`agentic-executive-gw`) -> Settings -> Rate-limiting:** enable **Sliding Window `30 req / 60s`** (global circuit breaker).
   - **Langfuse Hobby -> Alerts (2 free alerts):** Alert #1 `Billable units > 40,000`; Alert #2 `Observations > 300 / 1 day`.

## 6. Atomic Commit Sequence
- [x] **Commit 1 (WP1):** `dc4cee8` — `feat(db): add expand-contract workspace isolation migration, shared limits, and security primitives`
  - Files: `migrations/0004_workspace_isolation.sql`, `wrangler.jsonc`, `worker-configuration.d.ts`, `src/worker/env.ts`, `.dev.vars.example`, `src/shared/constants.ts`, `src/shared/types.ts`, `src/shared/schemas.ts`, `src/worker/security/session.ts`, `src/worker/security/session.test.ts`, `src/worker/security/rate-limit.ts`, `src/worker/security/rate-limit.test.ts`, `src/worker/security/guards.ts`, `src/worker/security/guards.test.ts`
  - Proof: `npm run cf-typegen && npm run db:migrate:local && npm run verify:fast` (`23/23` files, `101/101` tests, Biome `140` files / `0` errors)
- [x] **Commit 2 (WP2 + WP3 + WP5 Worker):** `40814cd` — `feat(security): isolate anonymous workspaces, enforce multi-layer rate limits, and add TTL reaper`
  - Files: `src/shared/types.ts`, `src/plugins/**`, `src/worker/**`, `tests/worker/**` (incl. `isolation-and-limits.worker.test.ts`)
  - Proof: `npm run verify:fast` (`24/24` files, `116/116` tests, Biome `143` files / `0` errors)
- [x] **Commit 3 (WP4 + WP5 E2E):** `234c250` — `feat(ui): add workspace session controls, quota indicators, rate-limit notices, and E2E isolation tests`
  - Files: `src/client/**`, `messages/en.json`, `messages/tr.json`, `tests/e2e/executive.spec.ts`
  - Proof: `npm run verify:fast` (`24/24` files, `116/116` tests, Biome `143` files / `0` errors) + local Playwright E2E (`1–4, 6, 7` passed; `0` severe WCAG AA violations; `24–25` total `/api/`+`/agents/` calls)

## 7. Pitfalls & Platform Guardrails
1. **First-Visit Parallel Fetch Race (`App.tsx`):** On first visit, firing `fetchPlugins`/`fetchTasks`/`fetchUsers`/`fetchKbDocuments` in parallel would trigger 4 unauthenticated requests and race cookie creation. Always `await fetchSession()` **first** before loading workspace/KB/plugins or mounting `ExecutiveChatView`.
2. **Global `UNIQUE` Collisions Across Demo Workspaces:** `users.email` and `tasks.key` previously had global `UNIQUE` constraints and fixed seeded IDs (`u-deniz`, `t-eng-42`). Migration `0004` recreates both tables with `UNIQUE(workspace_id, email)` and `UNIQUE(workspace_id, key)`, and `seedDemoData` must generate workspace-scoped primary keys (e.g., `${workspaceId}-u-deniz`, `${workspaceId}-t-eng-42`) and counters (`task_key:${workspaceId}`).
3. **Expand-Contract `installed_plugins` Safety:** Keep `installed_plugins` intact in D1 while migrating runtime reads/writes to `workspace_plugins` so live Workers remain compatible during rollout.
4. **FTS5 `unicode61` Hyphen Tokenization:** SQLite's `unicode61` splits on hyphens; using hyphen-free IDs (`ws` + 24 hex chars) guarantees `workspace_id:<id>` matches as one exact token inside `kb_document_chunks_fts_v2` and `kb_memories_fts_v2`.
5. **Vectorize Metadata Index Timing & Free Tier Ceiling:** `workspace_id` metadata indexes **must** be created before vectors are upserted (earlier vectors are invisible to `filter`). Enforce `MAX_DOC_CHUNKS = 30`, `MAX_WORKSPACE_KB_DOCS = 5`, `GLOBAL_MAX_ACTIVE_VECTORS = 5500`, and Cron LRU eviction to stay inside Vectorize Free Tier's 5M stored dims (`~6,510` vectors at 768d).
6. **WebSocket Bypass + `AIChatAgent` Retry Loop + Langfuse Budget:** A single WebSocket upgrade passes Hono middleware once, then sends unlimited turns directly into `onChatMessage`. Check `RL_CHAT_WS` (`2 / 10s`), `RL_CHAT_IP` (`12 / 60s`), `MAX_CHAT_MESSAGE_CHARS`, and atomic D1 daily quota (`50/day`) inside `onChatMessage` **before** creating Langfuse spans or calling `streamText()`. Skip quota charging on tool-approval continuation turns. Never throw `APICallError` on quota/rate-limit rejections (durable recovery retries `429`s).
7. **`routeAgentRequest` Exposure & CSWSH:** `routeAgentRequest` matches **every** DO binding in `env`. Check both `route.className` and `route.name` inside **both** `onBeforeConnect` and `onBeforeRequest`. Hono's `csrf()` middleware does **not** protect WebSocket `GET` upgrades — validate exact `Origin` match and `Sec-Fetch-Site === "same-origin"` (when present).
8. **Immutable WebSocket Upgrade Headers:** Never mount `secureHeaders()` or header-mutating middleware on `/agents/*` — Workers WebSocket upgrade responses have immutable headers and throw.
9. **Workflow SSE Eavesdropping:** `GET /api/kb/ingest/:workflowId/events` must verify ownership in D1 (`SELECT id FROM kb_documents WHERE workflow_id = ? AND workspace_id = ?`) before calling `KB_INGEST_WORKFLOW.get(workflowId).subscribe()`.
10. **Local Dev Cookie Prefix:** `__Host-` requires HTTPS (`Secure`). Use `ae_ws` (`secure: false`) strictly on `localhost` / `127.0.0.1`, and `__Host-ae_ws` (`secure: true`) everywhere else.
11. **Production Auto-CD Ordering:** Pushing to `main` automatically runs remote D1 migrations and deploys via `.github/workflows/ci.yml`. Set `SESSION_SECRET`, create the two Vectorize `workspace_id` metadata indexes, and add the R2 4-day lifecycle rule **before** pushing Plan 009 to `main`.
12. **Worker Test Schema & Generated Types:** All 4 existing Worker test files (`agent-hitl`, `health-and-db`, `kb-lifecycle`, `workspace-and-plugins`) must apply `0004_workspace_isolation.sql?raw` in `beforeAll` (never `beforeEach`). Run `npm run cf-typegen` after updating `wrangler.jsonc`.

## 8. Orchestration & Verification Checkpoints
- **WP1 -> WP2 -> WP3 -> WP4 -> WP5** executed via `.agents/skills/orchestrate-work/SKILL.md` only after explicit user approval.
- **Verification Gate:** `npm run db:migrate:local`, `npm run verify:fast` (`typecheck` + `lint` + `test:unit` + `test:worker`), `npm run build`, and Playwright E2E + `@axe-core/playwright` WCAG AA check (Light & Dark, TR & EN).
- **Blind Reviewer Gate:** Read-only Blind Reviewer subagent auditing `git diff`, `docs/INVARIANTS.md`, and this plan (checking CSWSH, IDOR, SQL tenant scoping, FTS5 scoping, Vectorize metadata filtering, rate-limit bypass paths, and UI WCAG compliance).
- **Close-out:** Confirm the 4 one-time Cloudflare production prerequisites are applied, move this plan verbatim to `docs/plans/archive/009-demo-isolation-rate-limits-and-security.md`, and update `docs/NOW.md`.

## 9. Completion Notes & Verified Baselines
- **Commits:** `dc4cee8` (WP1), `40814cd` (WP2/WP3/WP5 Worker + Blind Review Fixes), `234c250` (WP4 UI/i18n + WP5 E2E).
- **Local D1 Migration:** `migrations/0004_workspace_isolation.sql` applied cleanly (FK-safe `users_v2`/`tasks_v2` drop order verified with `PRAGMA foreign_key_check` returning `[]`).
- **Verification Gate:** `npm run verify:fast` (`typecheck` PASS across 3 tsconfig projects + Paraglide compile, Biome `143` files / `0` errors, Vitest `24/24` files / `116/116` tests — 18 unit files / 76 tests, 6 worker files / 35+5 tests incl. `isolation-and-limits.worker.test.ts` `15/15`) and `npm run build` PASS.
- **Playwright E2E (Local):** Journeys `1, 2, 3, 4, 6, 7` passed (`0` severe Light/Dark `axe-core` WCAG AA violations, `0` console/HTTP errors, `24–25` total `/api/`+`/agents/` calls well inside `RL_API: 60/60s`, cross-context isolation and `Reset demo workspace` confirmed). Journey `5` (`POST /api/kb/search`) requires remote Vectorize (unsupported in local Miniflare stub) — verify post-deploy on `workers.dev`.
- **Blind Reviewer Gate:** 3-round adversarial review converged to **`VERDICT: PASS`** (`956baaa7-311d-4173-bd78-c2105b213374`: `0` BLOCKER, `0` MAJOR, `5` MINOR non-blocking notes).
  - *Resolved during fix rounds:* stale post-reset/expired cookie guard in `sessionMiddleware` & `guardAgent`; LRU eviction filtering only vector-holding workspaces + reduced reaper batch (`10` expired / `6` LRU); `POST /api/chat/attachments` `RL_CHAT_IP` + 15-object R2 cap; `undoKbAuditAction` & `undoAuditAction` atomic `meta.changes === 0` claims + cap checks; `saveMemory` exact-hash `NOOP` fast-path ordering; `createDocumentUpload` `'failed'` + R2 delete + quota refund on `workflow.create()` failure; `resolveMemoryConflict` atomic claim + `keep_both` global ceiling check; attachment marker stripping before `MAX_CHAT_MESSAGE_CHARS` + distinct `TOO_MANY_ATTACHMENTS` notice; `streamText` `maxRetries: 0`; `Composer` wrap + `limitLocked` disable on attach/drop/paste; unconditional `RL_API` + `Origin` guard on `guardAgent`; fail-closed `resolveSessionSecret` unless `ENVIRONMENT` is `local`/`development`/`test`; `fetchSession()` in-flight dedup for React StrictMode.
- **Cloudflare Production Prerequisites Applied (CLI):**
  - `SESSION_SECRET` uploaded via `wrangler secret put SESSION_SECRET`.
  - Vectorize `workspace_id` string metadata indexes created on `kb-docs` (`230e8e30-47b0-4729-b0ac-bccdb83f578c`) and `kb-memories` (`f7052e56-da11-41e2-8972-8d7ad688ec04`).
  - R2 lifecycle rule `expire-demo-workspaces` (`workspaces/`, `4` days = `96h`) added to `agentic-executive-kb`.
- **Optional Dashboard-Only Layer 3 Follow-Ups:**
  - Cloudflare AI Gateway (`agentic-executive-gw`) -> Settings -> Rate-limiting: Sliding Window `30 req / 60s`.
  - Langfuse Hobby -> Alerts (2 free): `Billable units > 40,000` and `Observations > 300 / 1 day`.
- **Deferred Non-Blocking Notes (Follow-Up):**
  - `resolveMemoryConflict` rollback on transient `db.batch()` failure + `replace_old` ceiling check when `oldId` is missing/inactive; `Composer.tsx` `onDragOver` guard when `limitLocked`; `createDocumentUpload` catch timestamp injection; `undoKbAuditAction` doc-chunk count ceiling precision; rollback failure-injection unit test.
