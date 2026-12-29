# Plan 011: Scheduled Automations & Executive Inbox

> **Status:** `Complete — Archived (2026-12-29)`  
> **Covers Backlog Items:** `F-01` (Ambient Briefings & Agent Inbox) + `F-12` (Scheduled Autonomous Actions & Routines) unified under one engine.

## 1. Objective & Explicit Non-Goals

- **Goal:** Build a single unified **Scheduled Automations & Executive Inbox** system for Agentic Executive. Users can create, list, inspect history, edit, pause/resume, delete, preview (`Dry Run`), and trigger (`Run Now`) one-shot, interval, calendar-recurring (`daily`, `weekly`, `monthly`, `cron`), bounded (`endsAtIso` / `maxRuns`), and ongoing automations from **both** natural-language chat (3 consolidated tools with full UI parity) and **two new Left Rail surfaces** (`Inbox` and `Automations`). Every automation executes through **one unified, isolated prompt-driven agent runner** supporting free-form instructions and natural conditions, governed by a single permission switch (`read_only` vs `read_write`), backed by D1 persistence, a workspace-scoped `WorkspaceHubAgent` Durable Object (exact-second one-shot alarms + hibernatable WebSocket live badge/Inbox sync), and `ScheduledJobWorkflow` (`WorkflowEntrypoint`).
- **Non-Goals (Do Not Build):**
  - No dual execution engines (`direct_action` JSON playback vs `agent_prompt` LLM) and no 3-mode taxonomy — every automation uses the single unified prompt-driven agent runner.
  - No blocking runtime HITL approval queue on scheduled runs — users authorize scope at creation time; reversible writes run autonomously and surface diffs + 1-click `[Undo]` in `Inbox` (irreversible Tier-3 destructive tools remain server-blocked per Invariant #7).
  - No interactive Scheduling Specialist Sub-Agent inside chat (Vercel AI SDK v7 forbids `toolApproval` inside sub-agents, loses prior thread context/attachments, and adds extra LLM round-trips).
  - No Web Push / VAPID Service Worker in v1.
  - No central `* * * * *` Cloudflare Cron Trigger polling D1.
  - No new npm dependencies (pure `Intl.DateTimeFormat` IANA/DST + 5-field cron math in `src/shared/scheduling.ts`).

## 2. Environment & Locked Decisions

- **Host & Toolchain:** Windows + PowerShell 5.1 dev host (chain commands with `;`, avoid `&&`/`||` and POSIX flags). Node `>= 22.0.0`, `npm`.
- **Runtime & Pinned Stack:** Single Cloudflare Worker (`compatibility_date: "2026-12-18"`, `compatibility_flags: ["nodejs_compat"]`), Hono `^4`, React 19 + Vite (`@cloudflare/vite-plugin`), Tailwind v4 (Nordic Slate Light / Obsidian Command Dark OKLCH tokens), Paraglide JS v3 (`@inlang/paraglide-js@^3.5.1`), `agents@0.37.1`, `@cloudflare/ai-chat@0.13.0`, `ai@^7.1.15`, `zod@^4.6.7`, Vitest 5 + `@cloudflare/vitest-plugin@^1.13.0`, Playwright + `@axe-core/playwright`, Biome `2.6.11`.
- **Single Unified Automation Model:** Every `scheduled_jobs` row represents one prompt-driven automation with `accessMode: "read_only" | "read_write"`, structured `scheduleSpec` (`once | interval | daily | weekly | monthly | cron` + optional `endsAtIso`, `maxRuns`), explicit IANA `timezone`, explicit `locale` (`"en" | "tr"`), and `status` (`"active" | "paused" | "completed" | "auto_paused"`).
- **Hybrid Scheduling Architecture (D1 + `WorkspaceHubAgent` DO + `ScheduledJobWorkflow`):**
  - `ExecutiveChatAgent` remains keyed per `(workspaceId, threadId)`.
  - `WorkspaceHubAgent extends Agent<AppEnv, WorkspaceHubState>` is keyed 1:1 by `workspaceId` (`/agents/workspace-hub-agent/<workspaceId>`).
  - `WorkspaceHubAgent` owns: (a) hibernatable WebSocket push of `WorkspaceHubState` to `LeftRail` badges and open `Inbox` / `Automations` / `Workspace` surfaces at `0 GB-s` idle cost; (b) exact-second one-shot alarm multiplexing computed from D1 `MIN(next_run_at)` for `status = 'active'` jobs; (c) 96h TTL self-destruct (`expireWorkspace` alarm).
  - Background alarm triggers dispatch `env.SCHEDULED_JOB_WORKFLOW.create({ id: deterministicId, params })` (`ScheduledJobWorkflow extends WorkflowEntrypoint<AppEnv, ScheduledJobWorkflowPayload>`).
  - Interactive `Run Now` and `Dry Run` call `executeScheduledJob(env, ...)` synchronously for instant user feedback and deterministic offline `vitest` worker testing. `Dry Run` forces `read_only` tools and writes zero `inbox_items` / `job_runs` mutations and does not increment `run_count` or daily quota.
- **Pure IANA Timezone + DST Scheduling (`src/shared/scheduling.ts`):**
  - `agents@0.37.1` `this.schedule(cron)` is strictly UTC-only (`ScheduleOptions` has no `timezone`). Never pass cron strings directly to `this.schedule()`.
  - Implement pure TypeScript IANA zoned-time + 5-field cron resolution in `src/shared/scheduling.ts` using `Intl.DateTimeFormat("en-US", { timeZone, year, month, day, hour, minute, second, hourCycle: "h23" }).formatToParts()`. Works identically across Node 22 (`test:unit`), `workerd` (`test:worker` and production), and browsers (`src/client/`).
  - DST policy: spring-forward nonexistent local time shifts forward once to the first valid instant; fall-back ambiguous local time fires once at the earlier offset.
  - Misfire policy on alarm wake: recurring jobs coalesce (execute at most once for the latest due slot, then compute the next future occurrence — never backfill missed runs); `once` jobs execute if within `SCHEDULE_ONCE_MISFIRE_WINDOW_MS` (60 min), otherwise mark `completed` and emit an `alert` Inbox item noting the missed run.
- **Chat Tools (3 Consolidated Tools — Total Active Tools = 18, inside Gemini `<= 20` cap):**
  1. `schedule_list` (Tier 0 — auto-run): lists all workspace automations or inspects one by `jobId` with optional recent `runs`.
  2. `schedule_create` (Tier 2 — `user-approval` rendering inline Level-1 `SchedulePreviewCard`): creates an automation after displaying deterministic server-computed next 3 local run timestamps, human summary, IANA timezone, `accessMode` badge, and prompt.
  3. `schedule_manage` (`action: "update" | "pause" | "resume" | "delete" | "run_now" | "dry_run"`): `dry_run` = Tier 0 auto-run; `pause | resume | run_now` = Tier 1 auto-run with compact receipt; `update | delete` = Tier 2 `user-approval` with preview card showing current job + diff / upcoming runs.
  - Register all 3 tools deterministically in `ExecutiveChatAgent` (fixed key order, never dynamically swapped per turn) to keep the `[tools]` prefix cache 100% stable.
- **Prefix-Cache-Safe Turn Clock (`<turn_context>`):**
  - Keep `tools`, static `system` prompt, and trailing `knowledgeManifest` unchanged across turns.
  - Client sends browser IANA timezone (`timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone`) in `ChatBodyOptionsSchema`.
  - Worker appends a non-persisted `<turn_context>` block (`nowLocalIso`, `dayOfWeek`, `timeZone`, `locale`) **only to the tail of the latest user `ModelMessage`** immediately before `streamText()`. Never inject per-turn timestamps into `system` and never persist `<turn_context>` into visible UI messages.
- **Autonomous Runner Guardrails (Invisible Under the Hood):**
  - `read_only` binds only enabled-plugin read tools (`workspace_search`, `workspace_get_member_workload`, `kb_search`, `web_search`) + `automation_skip_notification`.
  - `read_write` binds enabled-plugin read + reversible write tools (`workspace_upsert_task`, `workspace_bulk_create_tasks`, `workspace_bulk_update_tasks`, `workspace_bulk_reassign`, `workspace_manage_member` [create/update only — `action === "remove"` rejected in deterministic server code], `workspace_bulk_create_members`, `kb_save_memory`) + `automation_skip_notification`. Tier-3 irreversible tools (`workspace_bulk_remove_members`, `workspace_manage_member(action="remove")`, `kb_delete_item(itemType="document")`) are **never bound** to scheduled runs (Invariant #7).
  - Natural conditions: if the user's condition is not satisfied (e.g., "only notify if overdue P0 tasks exist"), the agent calls `automation_skip_notification({ reason })` -> run logs as `status = 'skipped'` in `job_runs`, zero `inbox_items` created, zero badge noise.
  - Idempotency: host-derived `idempotencyKey = sha256(workspaceId | jobId | scheduledForIso)` inserted via `INSERT OR IGNORE` into `job_idempotency_keys` (`PRIMARY KEY`) prior to executing a scheduled run; duplicate triggers exit early (`deduplicated: true`).
  - Quotas & safety caps: `MAX_ACTIVE_SCHEDULES_PER_WORKSPACE = 5`, `MAX_TOTAL_SCHEDULES_PER_WORKSPACE = 15`, `MIN_SCHEDULE_INTERVAL_MINUTES = 15`, `MAX_DAILY_SCHEDULED_RUNS = 20` (atomic column on `workspace_usage`), `MAX_SCHEDULED_AGENT_STEPS = 8`, `SCHEDULE_IDLE_AUTO_PAUSE_HOURS = 24` (auto-pauses recurring jobs when `workspaces.last_active_at` is older than 24h instead of burning LLM/Workflow quota), and **Circuit Breaker** (`3` consecutive run failures -> `status = 'auto_paused'` + urgent `alert` Inbox item).
  - Language neutrality (Invariant #14): zero `AsyncLocalStorage` in DO Alarms or Workflows; `locale` and `timezone` are persisted on `scheduled_jobs`; system/status/error labels stored as neutral `{ code, params }` JSON.
- **Left Rail & UI Design (`DESIGN.md` Layout A):**
  - Expand `AppSurface` (`4 -> 6` items): `"chat" | "inbox" | "workspace" | "knowledge" | "automations" | "marketplace"`.
  - `Inbox` sits directly beneath `Executive Chat` (Phosphor `Tray` icon): passive unread items (`briefing` / `action_receipt`) display a subtle `--accent-primary` Teal dot; urgent alerts (`kind === "alert"`) display a numeric `--status-danger` badge (`aria-live="polite"`).
  - `Automations` sits between `Knowledge Hub` and `Marketplace` (Phosphor `ClockClockwise` icon).
  - Day-0 Demo Seed (`src/worker/db/seed.ts`): seeds 1 **`paused`** sample automation (*"Weekday 09:00 Executive Briefing"*) + 1 unread sample **`briefing`** Inbox item using relative dates so fresh demo workspaces showcase both surfaces immediately with zero background quota burn.

## 3. Ruled Out (Do Not Re-Propose)

- **Dual execution engines (`direct_action` JSON playback + `agent_prompt` LLM)** — tiny `~$0.0002` token savings does not justify maintaining two runners, two schemas, and two editor UIs; *re-evaluation trigger:* high-volume paid workspaces exceeding `>500` literal mechanical runs/day.
- **Blocking runtime HITL approval queue on scheduled runs** — defeats the core value of autonomous scheduled execution once the user explicitly authorized scope at creation; *re-evaluation trigger:* enterprise tier adding opt-in Tier-3 destructive routines.
- **Interactive Scheduling Specialist Sub-Agent ("Agent-as-a-Tool") in chat** — Vercel AI SDK v7 forbids `toolApproval` inside sub-agents, loses prior thread context/attachments, and adds `1–2` extra LLM round-trips; *re-evaluation trigger:* active chat tool catalog exceeding `~30+` tools with multi-MCP ecosystems.
- **8 fine-grained CRUD scheduling tools or 1 monolithic mega-tool** — 8 tools push active tools past Gemini's `<= 20` cap; 1 mega-tool nearly triples zero-tool-call failures (`10.2% -> 28.2%`, MCP-GRANITE Sept 2026); *re-evaluation trigger:* never for this domain.
- **Central `* * * * *` Cloudflare Cron Trigger polling D1** — wastes `1,440` D1 scans/day at zero traffic, uses 1 of 5 Free Cron slots, and hits the 10ms Free CPU cap; *re-evaluation trigger:* never while per-workspace DO Alarms operate cleanly.
- **`AgentWorkflow` (`agents/workflows`) instead of plain `WorkflowEntrypoint`** — scheduled runs do not use runtime `waitForApproval()`, and `WorkflowEntrypoint` avoids hidden DO tracking tables while matching existing `KnowledgeIngestWorkflow`; *re-evaluation trigger:* if multi-day human-paused workflows are added later.
- **`globalThis.Temporal` inside `src/shared/`** — Node 22 (`test:unit`) and `tsconfig` `lib: ["ES2023"]` lack native `Temporal`, whereas pure `Intl.DateTimeFormat` runs identically across Node 22, `workerd`, and browsers with zero dependencies; *re-evaluation trigger:* once Node LTS and TypeScript `lib` ship `Temporal` natively.
- **`limits.concurrency` on `WorkflowBinding` in `wrangler.jsonc`** — verified against installed `wrangler@4.176.0` `config-schema.json`: `WorkflowBinding.limits` has `additionalProperties: false` and only permits `steps`; *re-evaluation trigger:* after upgrading `wrangler` to a version exposing `concurrency` on `WorkflowBinding`.
- **Header notification bell drawer** — structurally collides with Layout A's `440px` On-Demand Right Split Pane; *re-evaluation trigger:* never under Layout A.
- **Web Push + VAPID Service Worker (v1)** — adds browser permission friction and VAPID secret/SW lifecycle overhead for 96h anonymous demos; *re-evaluation trigger:* post-v1 authenticated persistent user accounts.

## 4. Strict File Scope

- **Create:**
  - `migrations/0005_scheduled_automations_and_inbox.sql`
  - `src/shared/scheduling.ts`
  - `src/shared/scheduling.test.ts`
  - `src/worker/agent/workspace-hub-agent.ts`
  - `src/worker/scheduling/service.ts`
  - `src/worker/scheduling/runner.ts`
  - `src/worker/scheduling/runner.test.ts`
  - `src/worker/workflows/scheduled-job-workflow.ts`
  - `src/worker/agent/tools/schedule-tools.ts`
  - `src/worker/routes/schedules.ts`
  - `src/worker/routes/inbox.ts`
  - `src/client/hooks/useWorkspaceHub.ts`
  - `src/client/features/inbox/InboxView.tsx`
  - `src/client/features/automations/AutomationsView.tsx`
  - `src/client/features/automations/AutomationEditorDialog.tsx`
  - `src/client/features/chat/cards/SchedulePreviewCard.tsx`
  - `tests/worker/scheduling-and-inbox.worker.test.ts`
  - `tests/unit/schedule-preview-card.test.ts`
- **Modify:**
  - `wrangler.jsonc`
  - `src/worker/env.ts`
  - `src/shared/constants.ts`
  - `src/shared/types.ts`
  - `src/shared/schemas.ts`
  - `src/shared/index.ts`
  - `src/worker/db/queries.ts`
  - `src/worker/db/seed.ts`
  - `src/worker/cleanup/reaper.ts`
  - `src/worker/agent/prompts.ts`
  - `src/worker/agent/hitl-policy.ts`
  - `src/worker/agent/executive-chat-agent.ts`
  - `src/worker/index.ts`
  - `src/client/lib/api.ts`
  - `src/client/providers/ShellProvider.tsx`
  - `src/client/components/shell/LeftRail.tsx`
  - `src/client/components/shell/AppShell.tsx`
  - `src/client/components/shell/CommandPalette.tsx`
  - `src/client/features/chat/ActivityTracePill.tsx`
  - `src/client/features/chat/MessageList.tsx`
  - `src/client/features/chat/ExecutiveChatView.tsx`
  - `src/client/App.tsx`
  - `messages/en.json`
  - `messages/tr.json`
  - `tests/worker/isolation-and-limits.worker.test.ts`
  - `src/worker/agent/hitl-policy.test.ts`
  - `src/worker/agent/prompts.test.ts`
  - `tests/e2e/executive.spec.ts`
- **Reference Only (Do Not Edit):**
  - `docs/INVARIANTS.md`, `docs/DESIGN.md`, `docs/ARCHITECTURE.md`, `src/worker/workflows/kb-ingest-workflow.ts`, `src/worker/workspace/service.ts`, `src/worker/kb/service.ts`
- **Do Not Touch:**
  - `migrations/0001_initial_schema.sql` through `migrations/0004_workspace_isolation.sql`, `wrangler.jsonc` DO migration tag `v1`, `biome.json`, `.githooks/*`, `.github/workflows/ci.yml`

## 5. Exact Contracts, Schemas & Symbols

### 5.1 D1 Migration (`migrations/0005_scheduled_automations_and_inbox.sql`)
Expand-contract migration — backward-compatible with live Workers (Invariant #10). Every `WHERE`/`JOIN`/FK column is indexed:

```sql
-- 0005_scheduled_automations_and_inbox.sql
-- Expand-contract migration: unified scheduled automations, run history,
-- executive inbox, idempotency keys, and daily scheduled run quota (Invariant #10).

ALTER TABLE workspace_usage ADD COLUMN scheduled_runs INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS scheduled_jobs (
	id TEXT PRIMARY KEY,
	workspace_id TEXT NOT NULL,
	title TEXT NOT NULL,
	prompt TEXT NOT NULL,
	access_mode TEXT NOT NULL CHECK (access_mode IN ('read_only', 'read_write')),
	schedule_spec_json TEXT NOT NULL,
	timezone TEXT NOT NULL,
	locale TEXT NOT NULL CHECK (locale IN ('en', 'tr')),
	status TEXT NOT NULL CHECK (status IN ('active', 'paused', 'completed', 'auto_paused')),
	next_run_at TEXT,
	last_run_at TEXT,
	run_count INTEGER NOT NULL DEFAULT 0,
	consecutive_failures INTEGER NOT NULL DEFAULT 0,
	last_error_code TEXT,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_scheduled_jobs_ws_status_next ON scheduled_jobs(workspace_id, status, next_run_at);
CREATE INDEX IF NOT EXISTS idx_scheduled_jobs_ws_updated ON scheduled_jobs(workspace_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS job_runs (
	id TEXT PRIMARY KEY,
	workspace_id TEXT NOT NULL,
	job_id TEXT NOT NULL REFERENCES scheduled_jobs(id) ON DELETE CASCADE,
	trigger_type TEXT NOT NULL CHECK (trigger_type IN ('scheduled', 'manual', 'dry_run')),
	scheduled_for TEXT,
	status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'skipped', 'failed')),
	summary_markdown TEXT NOT NULL DEFAULT '',
	actions_json TEXT NOT NULL DEFAULT '[]',
	skip_reason TEXT,
	error_code TEXT,
	error_message TEXT,
	started_at TEXT NOT NULL,
	finished_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_job_runs_ws_job_started ON job_runs(workspace_id, job_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_job_runs_ws_started ON job_runs(workspace_id, started_at DESC);

CREATE TABLE IF NOT EXISTS inbox_items (
	id TEXT PRIMARY KEY,
	workspace_id TEXT NOT NULL,
	job_id TEXT,
	run_id TEXT,
	kind TEXT NOT NULL CHECK (kind IN ('briefing', 'action_receipt', 'alert')),
	severity TEXT NOT NULL CHECK (severity IN ('info', 'warn', 'danger')),
	title TEXT NOT NULL,
	body_markdown TEXT NOT NULL,
	meta_code TEXT,
	meta_params_json TEXT NOT NULL DEFAULT '{}',
	actions_json TEXT NOT NULL DEFAULT '[]',
	status TEXT NOT NULL DEFAULT 'unread' CHECK (status IN ('unread', 'read', 'archived')),
	created_at TEXT NOT NULL,
	read_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_inbox_ws_status_created ON inbox_items(workspace_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inbox_ws_job ON inbox_items(workspace_id, job_id);

CREATE TABLE IF NOT EXISTS job_idempotency_keys (
	key TEXT PRIMARY KEY,
	workspace_id TEXT NOT NULL,
	job_id TEXT NOT NULL,
	run_id TEXT NOT NULL,
	created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_job_idem_ws_created ON job_idempotency_keys(workspace_id, created_at);
```

### 5.2 Shared Constants (`src/shared/constants.ts`)
```ts
export const MAX_ACTIVE_SCHEDULES_PER_WORKSPACE = 5;
export const MAX_TOTAL_SCHEDULES_PER_WORKSPACE = 15;
export const MIN_SCHEDULE_INTERVAL_MINUTES = 15;
export const MAX_DAILY_SCHEDULED_RUNS = 20;
export const MAX_SCHEDULED_AGENT_STEPS = 8;
export const SCHEDULE_IDLE_AUTO_PAUSE_HOURS = 24;
export const SCHEDULE_CIRCUIT_BREAKER_FAILURES = 3;
export const SCHEDULE_ONCE_MISFIRE_WINDOW_MS = 60 * 60 * 1000;
```

### 5.3 Shared Schemas & Types (`src/shared/schemas.ts`, `src/shared/types.ts`, `src/shared/index.ts`)
- Zod v4 schemas:
  - `ScheduleAccessModeSchema = z.enum(["read_only", "read_write"])`
  - `ScheduleStatusSchema = z.enum(["active", "paused", "completed", "auto_paused"])`
  - `ScheduleTriggerTypeSchema = z.enum(["scheduled", "manual", "dry_run"])`
  - `JobRunStatusSchema = z.enum(["running", "completed", "skipped", "failed"])`
  - `InboxItemKindSchema = z.enum(["briefing", "action_receipt", "alert"])`
  - `InboxItemSeveritySchema = z.enum(["info", "warn", "danger"])`
  - `InboxItemStatusSchema = z.enum(["unread", "read", "archived"])`
  - `LocalTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)`
  - `ScheduleSpecSchema`: discriminated union on `kind`:
    - `{ kind: "once"; runAtIso: string; endsAtIso?: string | null; maxRuns?: number | null }`
    - `{ kind: "interval"; everyMinutes: number (int, min 15, max 43200); endsAtIso?: string | null; maxRuns?: number | null }`
    - `{ kind: "daily"; localTime: string; endsAtIso?: string | null; maxRuns?: number | null }`
    - `{ kind: "weekly"; daysOfWeek: number[] (1=Mon..7=Sun, min 1, max 7); localTime: string; endsAtIso?: string | null; maxRuns?: number | null }`
    - `{ kind: "monthly"; dayOfMonth: number (1..31) | "last"; localTime: string; endsAtIso?: string | null; maxRuns?: number | null }`
    - `{ kind: "cron"; expression: string (validated 5-field cron); endsAtIso?: string | null; maxRuns?: number | null }`
  - `CreateScheduleInputSchema`: `{ title (1..120), prompt (1..4000), accessMode, schedule: ScheduleSpecSchema, timezone? (IANA string, max 64), locale?, startPaused? }`
  - `UpdateScheduleInputSchema`: partial patch of `{ title, prompt, accessMode, schedule, timezone, locale, status: "active" | "paused" }` (at least 1 field).
  - `UpdateInboxItemInputSchema`: `{ status: InboxItemStatusSchema }`
  - `RunScheduleInputSchema`: `{ dryRun?: boolean }`
  - Extend `ChatBodyOptionsSchema` with optional `timeZone: z.string().min(1).max(64).optional()`.
- TypeScript types (`src/shared/types.ts`):
  - `ScheduledJob` (includes derived `upcomingRuns: string[]` and `humanSchedule: string` from API responses)
  - `ExecutedActionReceipt`: `{ toolName: string; summaryCode: string; summaryParams: Record<string, string | number | boolean>; auditId?: string; auditScope?: "workspace" | "kb"; entityId?: string; entityKey?: string }`
  - `JobRun`
  - `InboxItem`
  - `WorkspaceHubState`: `{ unreadPassiveCount: number; unreadAlertCount: number; activeScheduleCount: number; revision: number; lastEventAt: string }`
  - Extend `WorkspaceQuota` with `scheduledRunsUsed: number; scheduledRunsLimit: number` (and matching fields in `WorkspaceQuotaSchema`).
  - Extend `WorkspaceLimits` with `maxActiveSchedules: number; maxTotalSchedules: number; minScheduleIntervalMinutes: number` (and matching fields in `WorkspaceLimitsSchema`).
- Re-export `src/shared/scheduling.ts` from `src/shared/index.ts`.

### 5.4 Pure IANA Timezone & Cron Module (`src/shared/scheduling.ts`)
Zero external deps, zero DOM/Hono/Workers imports (passes Biome `src/shared` restriction):
- `export function isValidIanaTimeZone(tz: string): boolean` — validates via `Intl.DateTimeFormat("en-US", { timeZone: tz })`.
- `export function parseCronExpression(expr: string): { minutes: number[]; hours: number[]; daysOfMonth: number[]; months: number[]; daysOfWeek: number[] } | null` — supports `*`, `*/n`, single values, ranges `a-b`, stepped ranges `a-b/n`, comma lists, and DOW `7 -> 0` normalization.
- `export function computeNextRunAt(spec: ScheduleSpec, timezone: string, afterDate: Date, completedRuns?: number): string | null` — returns next UTC ISO string strictly after `afterDate`, respecting `endsAtIso`, `maxRuns`, DST spring-forward (shift forward once to first valid instant), and fall-back (fire once at earlier offset). Returns `null` when complete.
- `export function computeUpcomingRuns(spec: ScheduleSpec, timezone: string, afterDate: Date, count?: number, completedRuns?: number): string[]` — default `count = 3`.
- `export function formatZonedTurnContext(now: Date, timezone: string, locale: Locale): { nowLocalIso: string; dayOfWeek: string; timeZone: string; locale: Locale }`
- `export function describeScheduleHuman(spec: ScheduleSpec, timezone: string, locale: Locale): string` — concise TR/EN human-readable description.

### 5.5 Worker Bindings & Security Routing (`wrangler.jsonc`, `src/worker/env.ts`, `src/worker/index.ts`)
- `wrangler.jsonc`:
  - Add DO binding `{ "name": "WorkspaceHubAgent", "class_name": "WorkspaceHubAgent" }` to `durable_objects.bindings`.
  - Append DO migration `{ "tag": "v2", "new_sqlite_classes": ["WorkspaceHubAgent"] }` to `migrations` (leave `v1` untouched!).
  - Add Workflow binding `{ "name": "scheduled-job-workflow", "binding": "SCHEDULED_JOB_WORKFLOW", "class_name": "ScheduledJobWorkflow", "limits": { "steps": 16 } }` to `workflows` (do NOT add `concurrency` — unsupported in `wrangler@4.176.0` schema).
  - Keep `assets.run_worker_first: ["/api/*", "/agents/*"]` untouched (Invariant #6).
- `src/worker/env.ts`: add `SCHEDULED_JOB_WORKFLOW` / `WorkspaceHubAgent` automatically via `npm run cf-typegen` (`Env` inheritance) without breaking test mocks.
- `src/worker/index.ts`:
  - Export `WorkspaceHubAgent` and `ScheduledJobWorkflow` alongside `ExecutiveChatAgent` and `KnowledgeIngestWorkflow`.
  - Add `"/api/schedules"` and `"/api/inbox"` to `PROTECTED_API_PREFIXES`.
  - Mount `app.route("/api/schedules", schedulesRoutes)` and `app.route("/api/inbox", inboxRoutes)`.
  - Update `guardAgent`:
    - If `route.className === "ExecutiveChatAgent"`, require `parseAgentRoomName(route.name)?.workspaceId === workspaceId` (existing behavior).
    - If `route.className === "WorkspaceHubAgent"`, require `route.name === workspaceId` (exact tenant match; otherwise `403 forbidden_room`).
    - Otherwise return `404 agent_not_found`.

### 5.6 `WorkspaceHubAgent` DO (`src/worker/agent/workspace-hub-agent.ts`)
- `export class WorkspaceHubAgent extends Agent<AppEnv, WorkspaceHubState>`
- `override initialState: WorkspaceHubState = { unreadPassiveCount: 0, unreadAlertCount: 0, activeScheduleCount: 0, revision: 0, lastEventAt: "" }`
- `override onConnect()`: resolves `workspaceId = this.name`, invokes `void this.syncWorkspace(workspaceId).catch(() => {})` and throttled `void this.ensureExpiryAlarm().catch(() => {})` (96h `expireWorkspace` alarm).
- Public RPC methods:
  - `syncWorkspace(workspaceId: string): Promise<WorkspaceHubState>` — validates `workspaceId === this.name`; counts unread `briefing|action_receipt` (`unreadPassiveCount`), unread `alert` (`unreadAlertCount`), and `status = 'active'` jobs (`activeScheduleCount`) in D1; calls `this.setState({ unreadPassiveCount, unreadAlertCount, activeScheduleCount, revision: (this.state?.revision ?? 0) + 1, lastEventAt: new Date().toISOString() })`; calls `this.rearmNextAlarm(workspaceId)`.
  - `rearmNextAlarm(workspaceId: string): Promise<void>` — validates `workspaceId === this.name`; queries `SELECT MIN(next_run_at) AS next_run_at FROM scheduled_jobs WHERE workspace_id = ? AND status = 'active' AND next_run_at IS NOT NULL`; cancels existing `triggerDueJobs` schedules via `listSchedules()` + `cancelSchedule()`; if a `next_run_at` exists, arms `await this.schedule(new Date(Math.max(Date.now() + 1000, Date.parse(nextRunAt))), "triggerDueJobs", { workspaceId }, { idempotent: true })`.
  - `triggerDueJobs(payload: { workspaceId: string }): Promise<void>` — validates workspace existence & expiry (`expires_at > nowIso`, otherwise destroys self); checks `SCHEDULE_IDLE_AUTO_PAUSE_HOURS` (`last_active_at < now - 24h` auto-pauses recurring jobs instead of running LLM); queries active jobs with `next_run_at <= nowIso`; for `once` jobs past `SCHEDULE_ONCE_MISFIRE_WINDOW_MS`, marks `completed` and creates an `alert` Inbox item; for runnable due jobs advances `next_run_at` (or marks `completed` for `once` / exhausted `maxRuns`/`endsAtIso`) in D1 and calls `env.SCHEDULED_JOB_WORKFLOW.create({ id: deterministicId, params: { workspaceId, jobId, scheduledForIso } })`; finally calls `rearmNextAlarm(workspaceId)` and `syncWorkspace(workspaceId)`.
  - `expireWorkspace(): Promise<void>` — calls `await this.destroy()`.
- Helper `notifyWorkspaceHub(env: AppEnv, workspaceId: string): Promise<void>` in `src/worker/scheduling/service.ts` wraps `getAgentByName(env.WorkspaceHubAgent, workspaceId)` RPC cleanly (safe no-op if DO binding is absent in unit tests).

### 5.7 Scheduling Service, Core Runner & Workflow
- **`src/worker/scheduling/service.ts`:**
  - `listScheduledJobs(db, workspaceId, now?)`
  - `getScheduledJobById(db, workspaceId, jobId, now?)`
  - `createScheduledJob(db, workspaceId, input, now?)` — enforces `MAX_TOTAL_SCHEDULES_PER_WORKSPACE` (15) and `MAX_ACTIVE_SCHEDULES_PER_WORKSPACE` (5), validates IANA `timezone` and `once` future timestamp, computes initial `nextRunAt`.
  - `updateScheduledJob(db, workspaceId, jobId, patch, now?)` — enforces active cap on resume, recomputes `nextRunAt`, resets `consecutive_failures = 0` when manually resumed.
  - `deleteScheduledJob(db, workspaceId, jobId)` — deletes row (cascades `job_runs`).
  - `listJobRuns(db, workspaceId, jobId, limit?)`
  - `listInboxItems(db, workspaceId, filters?)`
  - `updateInboxItemStatus(db, workspaceId, itemId, status, now?)`
  - `markAllInboxRead(db, workspaceId, now?)`
  - `createInboxItem(db, input)`
  - `countWorkspaceHubBadges(db, workspaceId)`
  - `notifyWorkspaceHub(env, workspaceId)`
- **`src/worker/db/queries.ts`:**
  - Extend `buildWorkspaceLimits()`, `getWorkspaceUsage()`, `reserveChatTurn()`, `reserveKbUpload()`, and add atomic `reserveScheduledRun(db, workspaceId, limit = MAX_DAILY_SCHEDULED_RUNS, now = new Date())`.
- **`src/worker/scheduling/runner.ts`:**
  - `computeRunIdempotencyKey(workspaceId, jobId, scheduledForIso): Promise<string>` — SHA-256 hex digest.
  - `executeScheduledJob(env: AppEnv, opts: { workspaceId: string; jobId: string; triggerType: ScheduleTriggerType; scheduledForIso?: string; now?: Date })`:
    1. Load job by `(workspaceId, jobId)`. If missing, return `{ status: "missing" }`.
    2. For `triggerType === "scheduled"`, atomically insert `idempotencyKey` (`INSERT OR IGNORE INTO job_idempotency_keys ...`); if `changes === 0`, return `{ status: "deduplicated" }`.
    3. For `triggerType !== "dry_run"`, atomically call `reserveScheduledRun(env.DB, workspaceId)`; if denied, record failed run (`error_code = "DAILY_SCHEDULED_RUN_QUOTA"`) + alert Inbox item and return.
    4. Build scoped tools from enabled plugins (`getEnabledPluginTools`):
       - `read_only` (or `dry_run`): keep ONLY `workspace_search`, `workspace_get_member_workload`, `kb_search`, `web_search` + add `automation_skip_notification`.
       - `read_write`: keep those read tools + `workspace_upsert_task`, `workspace_bulk_create_tasks`, `workspace_bulk_update_tasks`, `workspace_bulk_reassign`, `workspace_manage_member` (wrapped to deterministically reject `action === "remove"` with `{ error: "TIER3_BLOCKED_IN_AUTOMATION" }`), `workspace_bulk_create_members`, `kb_save_memory` + `automation_skip_notification`. Never bind `workspace_bulk_remove_members` or `kb_delete_item`.
       - Wrap write tools to capture every returned `{ auditId, auditScope, entityId, entityKey, summaryCode, summaryParams }` into `executedActions[]`.
    5. Run isolated `generateText({ model, system, prompt, tools, toolChoice: "auto", maxOutputTokens: 2048, stopWhen: stepCountIs(MAX_SCHEDULED_AGENT_STEPS), telemetry })` passing explicit `{ locale: job.locale }` and `<turn_context>` (zero `AsyncLocalStorage`, post-RAG reply-language anchor preserved, Langfuse OTel flush in `finally`).
    6. If `dry_run`: return `{ status: skipped ? "skipped" : "completed", triggerType: "dry_run", summaryMarkdown, actions: [], skipped, skipReason }` with zero DB writes.
    7. If `scheduled | manual`: insert `job_runs` row, update `scheduled_jobs` (`last_run_at`, `run_count = run_count + 1`, `consecutive_failures = 0`, `last_error_code = NULL`). If `!skipped`, insert `inbox_items` (`kind = actions.length > 0 ? "action_receipt" : "briefing"`, `severity = "info"`).
    8. On thrown error: insert failed `job_runs` row, increment `consecutive_failures`; if `consecutive_failures >= SCHEDULE_CIRCUIT_BREAKER_FAILURES`, update `status = 'auto_paused'`, `next_run_at = NULL`, and insert urgent `inbox_items` (`kind = "alert"`, `severity = "danger"`, `meta_code = "inbox_alert_auto_paused"`).
- **`src/worker/workflows/scheduled-job-workflow.ts`:**
  - `export class ScheduledJobWorkflow extends WorkflowEntrypoint<AppEnv, ScheduledJobWorkflowPayload>`:
    - Step 1 (`execute-scheduled-job`): invokes `executeScheduledJob(this.env, { workspaceId, jobId, triggerType: "scheduled", scheduledForIso })`.
    - Step 2 (`sync-workspace-hub`): invokes `notifyWorkspaceHub(this.env, workspaceId)`.
    - Only 2 steps/execution to preserve the Free Tier 3,000 steps/day budget.
- **`src/worker/cleanup/reaper.ts`:**
  - Destroy `env.WorkspaceHubAgent.get(idFromName(workspaceId)).destroy()` (wrapped in try/catch).
  - Delete workspace rows from `job_idempotency_keys`, `inbox_items`, `job_runs`, `scheduled_jobs` inside the existing atomic D1 cleanup batch.
- **`src/worker/db/seed.ts`:**
  - Idempotently seed 1 **`paused`** sample automation (`${workspaceId}-sched-brief`: *"Weekday 09:00 Executive Briefing"*, `daily 09:00`, `UTC`, `read_only`) and 1 unread sample **`briefing`** Inbox item (`${workspaceId}-inbox-welcome`) referencing relative demo tasks/workload so fresh demo workspaces showcase both surfaces immediately with zero background quota burn.

### 5.8 REST Routes (`src/worker/routes/schedules.ts`, `src/worker/routes/inbox.ts`)
All routes inherit `sessionMiddleware`, CSRF origin check, `bodyLimit` (64 KiB), and `RL_API` via `PROTECTED_API_PREFIXES`:
- `GET /api/schedules` -> `{ ok: true, jobs: ScheduledJob[] }`
- `POST /api/schedules` -> `{ ok: true, job: ScheduledJob }` (201) + `notifyWorkspaceHub`
- `GET /api/schedules/:id` -> `{ ok: true, job: ScheduledJob, runs: JobRun[] }`
- `PATCH /api/schedules/:id` -> `{ ok: true, job: ScheduledJob }` + `notifyWorkspaceHub`
- `DELETE /api/schedules/:id` -> `{ ok: true, id }` + `notifyWorkspaceHub`
- `POST /api/schedules/:id/run` (`{ dryRun?: boolean }`) -> `{ ok: true, result }` + `notifyWorkspaceHub` (when not `dryRun`)
- `GET /api/inbox?status=all&kind=all&limit=50` -> `{ ok: true, items: InboxItem[], counts: { unreadPassive, unreadAlert } }`
- `PATCH /api/inbox/:id` (`{ status }`) -> `{ ok: true, item: InboxItem }` + `notifyWorkspaceHub`
- `POST /api/inbox/mark-all-read` -> `{ ok: true }` + `notifyWorkspaceHub`

### 5.9 Chat Tools (`src/worker/agent/tools/schedule-tools.ts`), HITL & `<turn_context>`
- `createScheduleTools(env, { workspaceId, locale, defaultTimeZone })`:
  - `schedule_list({ jobId?, includeHistory? })`: Tier 0 (`not-applicable`).
  - `schedule_create({ title, prompt, accessMode, schedule, timezone?, locale? })`: Tier 2 (`user-approval`, payload `code: "hitl_schedule_create"`, `preview: { title, prompt, accessMode, schedule, timezone, humanSchedule, upcomingRuns }`). Creates job and calls `notifyWorkspaceHub`.
  - `schedule_manage({ action: "update" | "pause" | "resume" | "delete" | "run_now" | "dry_run", jobId, patch? })`:
    - `dry_run`: Tier 0 (`not-applicable`), runs `executeScheduledJob(..., triggerType: "dry_run")`.
    - `pause | resume | run_now`: Tier 1 (`not-applicable`), executes immediately and returns compact receipt + calls `notifyWorkspaceHub`.
    - `update | delete`: Tier 2 (`user-approval`, payload `code: "hitl_schedule_update" | "hitl_schedule_delete"`, `preview` hydrated from D1 with current job title/schedule + updated `upcomingRuns` if `update`).
- `src/worker/agent/prompts.ts`:
  - Add `formatTurnContextBlock(ctx)` helper producing `<turn_context>nowLocalIso: ..., dayOfWeek: ..., timeZone: ..., locale: ...</turn_context>`.
  - Add 1 concise scheduling rule to `buildSystemPrompt` (stable static prefix): instruct LLM to pass structured schedule intents (never do mental calendar math) to `schedule_create`/`schedule_manage` using `<turn_context>`.
- `src/worker/agent/executive-chat-agent.ts`:
  - Register `...createScheduleTools(...)` in fixed key order inside `tools` (total = 18 tools, static per session).
  - Read `timeZone` from `ChatBodyOptionsSchema` (fallback `"UTC"` if missing/invalid).
  - Append `<turn_context>` only to the final user message inside `modelMessages` immediately before `streamText()` (never persisted to DO UI messages).

### 5.10 Client Surfaces & Live Sync
- `src/client/hooks/useWorkspaceHub.ts`: connects via `useAgent<WorkspaceHubState>({ agent: "workspace-hub-agent", name: workspaceId })`; exposes `{ hubState, connected }` and invokes `onRevisionChange` when `state.revision` increments so `App.tsx` silently refreshes `inbox`, `schedules`, and `workspace`/`kb` state.
- `src/client/lib/api.ts`: typed fetchers for all `/api/schedules*` and `/api/inbox*` endpoints.
- `src/client/providers/ShellProvider.tsx`: extend `AppSurface` to `"chat" | "inbox" | "workspace" | "knowledge" | "automations" | "marketplace"`; add optional `pendingChatDraft: { text: string; id: string } | null` + `openChatWithContext(text: string)` for Inbox **`Continue in Chat`** handoff.
- `src/client/components/shell/LeftRail.tsx`: 6 nav entries ordered `chat`, `inbox` (`Tray` icon; Precision Teal dot when `unreadPassiveCount > 0 && unreadAlertCount === 0`, numeric `--status-danger` badge when `unreadAlertCount > 0`; `aria-live="polite"`), `workspace`, `knowledge`, `automations` (`ClockClockwise` icon), `marketplace`. Support both `232px` expanded and `56px` collapsed modes cleanly.
- `src/client/components/shell/CommandPalette.tsx`: add quick navigation entries for `Inbox` and `Automations`.
- `src/client/features/inbox/InboxView.tsx`: filter tabs (`All` / `Unread` / `Alerts`), `Mark All Read`, cards showing kind badge, localized timestamp, source automation chip + 1-click `Pause / Resume`, markdown body via `ChatMarkdown`, executed action receipts with 1-click **`[Undo]`** (reusing existing `onUndoAudit`), `Mark Read` / `Archive`, and **`Continue in Chat`**.
- `src/client/features/automations/AutomationsView.tsx` + `AutomationEditorDialog.tsx`: header with quota pill (`active / 5`), `+ New Automation` CTA, clean card/row list with status pill (`Active` / `Paused` / `Completed` / `Auto-Paused`), `accessMode` pill (`Read-Only` / `Read & Write`), human cadence + next run timestamp (IANA TZ), 1-click `Pause / Resume` toggle, `Run Now`, `Dry Run` (opens `Test`-badged preview modal showing markdown + skipped reason), `Edit`, `Delete` (`AlertDialog`), and expandable `Run History`. Editor dialog supports all 6 schedule kinds (`once | interval | daily | weekly | monthly | cron`), optional `endsAtIso` / `maxRuns`, IANA timezone selector (default browser TZ), and live client-computed next-3-runs preview via `computeUpcomingRuns`.
- `src/client/features/chat/cards/SchedulePreviewCard.tsx`: Level-1 inline GenUI card rendered inside `MessageList.tsx` for `schedule_create` / `schedule_manage` approvals (showing `accessMode` badge, exact next 3 local timestamps + IANA TZ, human schedule, prompt summary) and settled receipts (`Open in Automations`).
- `src/client/features/chat/ActivityTracePill.tsx`: add human labels for `schedule_list`, `schedule_create`, `schedule_manage`.
- `src/client/features/chat/ExecutiveChatView.tsx`: send `timeZone` in chat request body and consume `pendingChatDraft` when handed off from `InboxView`.
- `messages/en.json` & `messages/tr.json`: full 1:1 TR/EN Paraglide v3 parity (zero `text-transform: uppercase`, Turkish-safe wording, `>= 12px` floor, Phosphor icons only, zero emojis, zero `transition: all`).

## 6. Atomic Commit Sequence

- [x] **Commit 1:** `feat(scheduling): add D1 migration 0005, shared schemas, and IANA/cron scheduler` *(committed `9590b92`)*
  - Files: `migrations/0005_scheduled_automations_and_inbox.sql`, `src/shared/constants.ts`, `src/shared/types.ts`, `src/shared/schemas.ts`, `src/shared/scheduling.ts`, `src/shared/scheduling.test.ts`, `src/shared/index.ts`
  - Work: Expand-contract D1 schema with all indexes, Zod v4 schemas, pure `Intl.DateTimeFormat` IANA + DST + 5-field cron math + unit tests (DST spring-forward/fall-back, `once`/`interval`/`daily`/`weekly`/`monthly`/`cron`, `maxRuns`/`endsAtIso`, TR/EN descriptions).
  - Proof: `npm run test:unit -- src/shared/scheduling.test.ts; npm run typecheck`

- [x] **Commit 2:** `feat(worker): add WorkspaceHubAgent DO, ScheduledJobWorkflow, runner, reaper, and seed` *(committed `0270f89`, Blind Review Checkpoint 1 `PASS`)*
  - Files: `wrangler.jsonc`, `src/worker/env.ts`, `src/worker/db/queries.ts`, `src/worker/db/seed.ts`, `src/worker/cleanup/reaper.ts`, `src/worker/scheduling/service.ts`, `src/worker/scheduling/runner.ts`, `src/worker/scheduling/runner.test.ts`, `src/worker/workflows/scheduled-job-workflow.ts`, `src/worker/agent/workspace-hub-agent.ts`
  - Work: Register `WorkspaceHubAgent` (migration `v2`) and `ScheduledJobWorkflow` (`limits.steps: 16`), run `npm run cf-typegen`, implement CRUD service, atomic `reserveScheduledRun`, unified `executeScheduledJob` runner (with `read_only`/`read_write`, Tier-3 block, `automation_skip_notification`, idempotency, circuit breaker), DO alarm multiplexer + WS state sync, idle auto-pause, reaper teardown, and day-0 paused automation + unread briefing seed.
  - Proof: `npm run cf-typegen; npm run test:unit -- src/worker/scheduling/runner.test.ts; npm run typecheck`

- [x] **Commit 3:** `feat(api): add schedules & inbox routes, 3 chat tools, HITL policy, and turn context` *(committed `3c6457a`, Blind Review Checkpoint 2 `PASS`)*
  - Files: `src/worker/routes/schedules.ts`, `src/worker/routes/inbox.ts`, `src/worker/agent/tools/schedule-tools.ts`, `src/worker/agent/hitl-policy.ts`, `src/worker/agent/hitl-policy.test.ts`, `src/worker/agent/prompts.ts`, `src/worker/agent/prompts.test.ts`, `src/worker/agent/executive-chat-agent.ts`, `src/worker/index.ts`, `tests/worker/scheduling-and-inbox.worker.test.ts`, `tests/worker/isolation-and-limits.worker.test.ts`
  - Work: Wire Hono routes under `PROTECTED_API_PREFIXES`, enforce `route.name === workspaceId` on `WorkspaceHubAgent` in `guardAgent`, add `schedule_list`/`schedule_create`/`schedule_manage` + HITL evaluation, append prefix-cache-safe `<turn_context>` to final user `ModelMessage`, and add comprehensive Worker integration tests (isolation, limits, idempotency, dry run, circuit breaker, idle auto-pause, reaper).
  - Proof: `npm run test:worker -- tests/worker/scheduling-and-inbox.worker.test.ts tests/worker/isolation-and-limits.worker.test.ts; npm run verify:fast`

- [x] **Commit 4:** `feat(client): add WorkspaceHub WS hook, LeftRail Inbox & Automations surfaces, and TR/EN i18n` *(committed `126b818`, TR/EN parity `561/561`)*
  - Files: `src/client/lib/api.ts`, `src/client/hooks/useWorkspaceHub.ts`, `src/client/providers/ShellProvider.tsx`, `src/client/components/shell/LeftRail.tsx`, `src/client/components/shell/AppShell.tsx`, `src/client/components/shell/CommandPalette.tsx`, `src/client/features/inbox/InboxView.tsx`, `src/client/features/automations/AutomationsView.tsx`, `src/client/features/automations/AutomationEditorDialog.tsx`, `src/client/App.tsx`, `messages/en.json`, `messages/tr.json`
  - Work: Connect live hibernatable WS hook, expand Left Rail to 6 items with tiered Teal dot / Danger numeric badge, build full `InboxView` and `AutomationsView` + `AutomationEditorDialog` with live next-3-runs preview, `Run Now`, `Dry Run`, `Run History`, `[Undo]`, and `Continue in Chat` handoff, and add complete TR/EN Paraglide parity.
  - Proof: `npm run verify:fast`

- [x] **Commit 5:** `feat(chat): render SchedulePreviewCard, trace labels, and send browser timeZone` *(committed `1938d80`, `28/28` test files, `173/173` tests)*
  - Files: `src/client/features/chat/cards/SchedulePreviewCard.tsx`, `src/client/features/chat/ActivityTracePill.tsx`, `src/client/features/chat/MessageList.tsx`, `src/client/features/chat/ExecutiveChatView.tsx`, `tests/unit/schedule-preview-card.test.ts`
  - Work: Render Level-1 inline GenUI confirmation/diff cards for `schedule_create` and `schedule_manage` approvals and settled receipts, send browser IANA `timeZone` in chat body, consume `pendingChatDraft` for `Continue in Chat`, and add unit tests.
  - Proof: `npm run verify:fast; npm run build`

- [x] **Commit 6:** `test(e2e): verify Inbox, Automations, Dry Run, badges, and WCAG AA in Playwright` *(committed `34514a9`; client echo/StrictMode fixes `c600b1e`, `bef6a1c`; Blind Review Checkpoint 3 remediation `cc172b9` `PASS`)*
  - Files: `tests/e2e/executive.spec.ts`
  - Work: Add E2E journey verifying seeded unread briefing in `Inbox`, seeded paused automation in `Automations`, creating/toggling/deleting a schedule, `Continue in Chat` handoff, TR/EN zero-reload switching, and `0` severe `axe-core` WCAG AA violations in Light & Dark modes.
  - Proof: `npm run test:e2e`

- [x] **Commit 7 (Final):** `docs(plan): archive plan 011 and update NOW.md` *(2026-12-29)*
  - Files: `docs/plans/archive/011-scheduled-automations-and-inbox.md` (moved verbatim from `docs/plans/active/`), `docs/NOW.md`
  - Work: Archive plan, update `docs/NOW.md` (`< 60 lines / < 5 KB`) with verified baselines and new migration `0005`, run final `npm run verify:fast && npm run build`.
  - Proof: `npm run verify:fast; npm run build`

## 7. Pitfalls & Platform Guardrails

1. **`wrangler@4.176.0` Workflow schema:** `WorkflowBinding.limits` has `additionalProperties: false` and permits only `{ steps }`. Do NOT put `concurrency` in `wrangler.jsonc`.
2. **DO Migration Safety:** Never edit DO migration tag `v1` (`ExecutiveChatAgent`). Always append `{ "tag": "v2", "new_sqlite_classes": ["WorkspaceHubAgent"] }`.
3. **UTC-Only `agents@0.37.1` Cron:** `this.schedule(cronString)` ignores timezones and runs strictly in UTC. Always resolve UTC `Date` via `src/shared/scheduling.ts` and arm one-shot `{ idempotent: true }` alarms.
4. **No `globalThis.Temporal` in `src/shared/`:** Node 22 (`test:unit`) and `tsconfig` `lib: ["ES2023"]` lack native `Temporal`. Stick to pure `Intl.DateTimeFormat`.
5. **Zero `AsyncLocalStorage` (Invariant #14):** DO Alarms and Workflows lose ALS context. Pass `{ locale }` explicitly and store system/error labels as neutral `{ code, params }` JSON.
6. **Fake-Timer-Safe SQLite Timestamps (Invariant #11):** Always pass `new Date().toISOString()` as bound SQL params — never rely on SQLite `CURRENT_TIMESTAMP`.
7. **Prefix Cache Preservation:** Never put volatile `<turn_context>` inside `buildSystemPrompt()`. Append only to the tail of the latest user `ModelMessage` before `streamText()`. Keep `tools` key order static per session.
8. **Cross-Tenant DO Isolation:** `guardAgent` in `src/worker/index.ts` must verify `route.name === workspaceId` for `WorkspaceHubAgent` (otherwise `403 forbidden_room`).
9. **Static Assets Quota (Invariant #6):** Keep `assets.run_worker_first: ["/api/*", "/agents/*"]` untouched.
10. **Tier-3 Prohibition (Invariant #7):** Scheduled `read_write` runs must never bind `workspace_bulk_remove_members` or `kb_delete_item(itemType="document")`, and `workspace_manage_member` must deterministically reject `action === "remove"`.
11. **Free Tier Quota Safety:** Seed sample automation strictly as `paused`; enforce 24h idle auto-pause, `MAX_ACTIVE_SCHEDULES_PER_WORKSPACE = 5`, `MAX_DAILY_SCHEDULED_RUNS = 20`, `MIN_SCHEDULE_INTERVAL_MINUTES = 15`, and 2-step Workflow execution (3,000 steps/day Free cap).
12. **Biome Import Boundaries:** `src/shared/scheduling.ts` must never import React, Hono, `cloudflare:*`, or `src/worker/*`; `src/client/*` must never import `src/worker/*` or `src/plugins/*`.
13. **Turkish Typography & A11y (Invariant #15):** Zero CSS `text-transform: uppercase` on user strings, `>= 12px` floor, Phosphor vector icons only, zero `transition: all`, `aria-live="polite"` on dynamic badges.

## 8. Orchestration & Verification Checkpoints

- **Work Packages (Zero-History Subagent Dispatch):**
  - **WP1 — Schema & Pure Shared Engine (Independent):** Commit 1 (`migrations/0005_*`, `src/shared/*`). *Return contract:* test output + list of exported symbols.
  - **WP2 — Worker Core, DO, Workflow, Reaper & Seed (Depends on WP1):** Commit 2 (`wrangler.jsonc`, `src/worker/scheduling/*`, `workspace-hub-agent.ts`, `scheduled-job-workflow.ts`, `queries.ts`, `seed.ts`, `reaper.ts`). *Return contract:* `cf-typegen` + unit test output + verified D1 index list.
  - **WP3 — Routes, 3 Chat Tools, HITL & Worker Tests (Depends on WP2):** Commit 3 (`routes/*`, `schedule-tools.ts`, `hitl-policy.ts`, `prompts.ts`, `executive-chat-agent.ts`, `worker/index.ts`, worker integration tests). *Return contract:* worker test output + `verify:fast` status.
  - **WP4 — Client Surfaces, WS Hook, GenUI Card & TR/EN i18n (Can start after WP1 API contracts lock; integrate after WP3):** Commits 4–5 (`useWorkspaceHub.ts`, `LeftRail.tsx`, `InboxView.tsx`, `AutomationsView.tsx`, `AutomationEditorDialog.tsx`, `SchedulePreviewCard.tsx`, `messages/{en,tr}.json`). *Return contract:* `verify:fast` + `build` output + Paraglide key parity count.
  - **WP5 — E2E Verification, Final Audit & Archive (Depends on WP3 + WP4):** Commits 6–7 (`tests/e2e/executive.spec.ts`, archive plan, update `docs/NOW.md`).
- **Blind Reviewer Checkpoints (Producer ≠ Reviewer):**
  - After **WP1 + WP2** (focus: D1 indexes, DST/cron math, idempotency, Tier-3 blocking, idle auto-pause, reaper cleanup, DO migration `v2`).
  - After **WP3** (focus: CSWSH/tenant guard `route.name === workspaceId`, HITL policy, `<turn_context>` prefix-cache hygiene, zero `AsyncLocalStorage`).
  - After **WP4 + WP5** (focus: `DESIGN.md` Layout A compliance, TR/EN parity, `axe-core` WCAG AA, zero forbidden imports).
  - Loop **`Fix (Implementer subagent) → Re-Review (read-only Blind Reviewer)`** until `VERDICT: PASS` on every checkpoint.
- **Final Release Gate:** Full `npm run verify:fast && npm run build && npm run test:e2e` observed passing with zero skipped tests or weakened thresholds before archiving to `docs/plans/archive/011-scheduled-automations-and-inbox.md`.
