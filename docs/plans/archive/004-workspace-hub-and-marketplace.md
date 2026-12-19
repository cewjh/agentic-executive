# Plan 004: Design System Shell, Marketplace & Workspace Hub

## 1. Objective & Explicit Non-Goals
- **Goal:** Build the complete **Nordic Slate (Light) + Obsidian Command (Dark)** design system (`Geist` + `Geist Mono`, unified Precision Teal accent, Phosphor icons), zero-reload **Paraglide JS v3.5.1 `LocaleProvider`** (`TR | EN`), **ThemeProvider** (`light | dark | system`), **Layout A App Shell** (collapsible slim left rail, `Cmd/Ctrl+\`, `Cmd/Ctrl+K`, on-demand resizable right split side-pane, 0-plugin Standalone Mode), typed `ExecutivePlugin` registry + D1 `installed_plugins` API + **Marketplace UI**, and full CRUD **Workspace Hub** (Tasks Kanban/List with keyboard move alternative, Team & Workload directory with live deterministic percentages & overdue counts, soft-delete + `[Undo]`, and Tier-3 cascading delete dry-run preview API).
- **Non-Goals (Do Not Build):**
  - No Knowledge Hub ingestion/vectorization or KB Inspector UI (Plan `005`).
  - No live LLM streaming chat loop or `AIChatAgent` tool execution (Plan `006` — Executive Chat renders a crisp placeholder/entry shell ready for `006`).
  - No Langfuse tracing or Playwright E2E suite (Plan `007`).

## 2. Environment & Locked Decisions
- **Pre-Flight Sync:** Read `docs/plans/archive/003-scaffold-and-foundation.md` (when completed) and verify exact installed versions, `src/shared/` export names, and `wrangler.jsonc` bindings before dispatching WPs.
- **Design System (`docs/DESIGN.md`):**
  - Three-layer OKLCH CSS variables (Primitive -> Semantic -> Component) for Nordic Slate Light (`#F1F5F9` / `#F8FAFC` / `#FFFFFF`, ink `#0F172A` / `#475569`) and Obsidian Command Dark (`#0C0E12` / `#111317` / `#181B21` / `#1F232B`, ink `#ECEFF4` / `#8E95A5`).
  - Single brand accent **Precision Teal** (`oklch(0.49 0.10 182)` / `~#0F766E` Light; `oklch(0.78 0.12 180)` / `~#2DD4BF` Dark w/ `#0B1215` ink, `<=5%` viewport pixels).
  - Self-hosted `Geist` (`geist/css/sans.css`) + `Geist Mono` (`geist/css/mono.css`), `latin` + `latin-ext`, narrow weights `400-550`, `12px` minimum floor, `tabular-nums`, `font-variant-ligatures: no-common-ligatures`.
  - Phosphor (`@phosphor-icons/react`) `1.5px` stroke monochrome icons; zero structural emojis; zero resting card shadows.
- **Layout A Shell:**
  - Left Rail: `232px` (>=1200px), `56px` icon-only (768-1199px), slide-over drawer (<768px), toggle `Cmd/Ctrl+\`.
  - Center Stage: Executive Chat (`max-w-[720px]`), Workspace Hub / Knowledge Hub / Marketplace full-bleed (`max-w-[1280px]` or fluid Kanban columns `280-300px`).
  - Right On-Demand Split Side-Pane: `440px` default (`360px-52vw`), drag-resizable, flush `1px` left hairline, `[Expand Full]` & `[Close Esc]`.
- **i18n (`Paraglide JS v3.5.1`):**
  - Zero-reload `LocaleProvider` calls `await setLocale(next, { reload: false })`, updates `document.documentElement.lang = next`, bumps React context version so every component re-renders cleanly without dropping WebSockets.
  - Cookie-first strategy (`PARAGLIDE_LOCALE`), zero `/tr/` URL prefixes. All user-visible strings stored in `messages/en.json` and `messages/tr.json` with zero hardcoded copy in components.

## 3. Ruled Out (Do Not Re-Propose)
- **`DM Sans`, `Plus Jakarta Sans`, `Satoshi`, `General Sans`:** Missing `tnum`, Turkish `fi` dot-loss bug `#42`, or closed-source license.
- **Direct calls to Paraglide `setLocale()` inside UI components:** Triggers full page reload; always go through `useLocale()`.
- **Permanent 3-column cockpit / top segmented mode switcher:** Breaks laptop viewport ergonomics and side-by-side chat+workspace inspection.
- **Internal MCP JSON-RPC mesh for first-party plugins:** Use typed TS `ExecutivePlugin` contract in-isolate.
- **Hardcoded overdue flags or static workload percentages:** Always compute via `src/shared/workload.ts`.
- **CSS `text-transform: uppercase` on user-generated strings:** Corrupts Turkish `i`/`İ` and `ı`/`I`.
- **Generic `transition: all` or bare `outline-none`:** Explicitly list properties; use `focus-visible` `2px` ring.

## 4. Strict File Scope
- **Create:**
  - `src/plugins/contract.ts` (`ExecutivePlugin`, `PluginContext`, `PluginAvailability`)
  - `src/plugins/registry.ts` (merges enabled plugins, checks availability, builds tool map)
  - `src/plugins/workspace-hub/index.ts` (plugin metadata + placeholder/tool factory wired in `006`)
  - `src/plugins/knowledge-hub/index.ts` (plugin metadata)
  - `src/plugins/web-research/index.ts` (plugin metadata + `checkAvailability(env)` checking optional search API key)
  - `src/worker/workspace/service.ts` (shared Workspace D1 service used by both HTTP routes and Plan `006` tools)
  - `src/worker/routes/plugins.ts`
  - `src/worker/routes/workspace.ts`
  - `tests/worker/workspace-and-plugins.worker.test.ts`
  - `src/client/styles/tokens.css` (3-layer OKLCH Light + Dark tokens)
  - `src/client/providers/LocaleProvider.tsx`, `src/client/providers/ThemeProvider.tsx`, `src/client/providers/ShellProvider.tsx`
  - `src/client/components/ui/*` (Button, Input, Select, Dialog, AlertDialog, Badge, Tooltip, Tabs, Toast, EmptyState — handcrafted Tailwind v4 primitives using tokens & full microstate matrix)
  - `src/client/components/shell/AppShell.tsx`, `LeftRail.tsx`, `SplitSidePane.tsx`, `CommandPalette.tsx`
  - `src/client/features/marketplace/MarketplaceView.tsx`
  - `src/client/features/workspace/WorkspaceHubView.tsx`, `TasksBoard.tsx`, `TasksList.tsx`, `TaskEditorDialog.tsx`, `TeamWorkloadView.tsx`, `MemberEditorDialog.tsx`, `DeleteMemberDialog.tsx`, `WorkspaceCompactPane.tsx`
  - `src/client/features/chat/ChatPlaceholderView.tsx` (replaced by real chat in Plan `006`)
  - `src/client/lib/api.ts` (typed HTTP client respecting cookie locale)
- **Modify:**
  - `src/worker/index.ts` (mount `/api/plugins` and `/api/workspace`)
  - `src/client/main.tsx`, `src/client/App.tsx`, `src/client/index.css`, `index.html` (`theme-color`, `color-scheme`)
  - `messages/en.json`, `messages/tr.json` (all Shell, Marketplace, Workspace Hub strings)
  - `docs/NOW.md` (post-completion update)
- **Reference Only (Do Not Edit):**
  - `docs/ARCHITECTURE.md`, `docs/DESIGN.md`, `docs/INVARIANTS.md`, `src/shared/*` (extend only if a real missing schema appears)

## 5. Exact Contracts, Schemas & Symbols

### 5.1 `src/plugins/contract.ts`
```ts
import type { PLUGIN_IDS } from "../shared/constants";
export type PluginId = (typeof PLUGIN_IDS)[number];
export type PluginAvailability =
  | { status: "ready" }
  | { status: "missing_api_key"; envVar: string; messageCode: string };

export interface PluginContext {
  env: Env;
  locale: "en" | "tr";
  sessionId?: string;
}

export interface ExecutivePlugin {
  id: PluginId;
  nameKey: string;
  descriptionKey: string;
  category: "operations" | "knowledge" | "research";
  defaultEnabled: boolean;
  requiredEnvHint?: string;
  checkAvailability(env: Env): PluginAvailability;
  toolScopes: ReadonlyArray<{ name: string; riskTier: 0 | 1 | 2 | 3 }>;
  createTools(ctx: PluginContext): Record<string, unknown>; // typed to AI SDK Tool in Plan 006
}
```

### 5.2 API Endpoints (Hono, Zod v4 validated, localized error codes)
- `GET /api/plugins` -> `{ plugins: Array<{ id, enabled, availability, toolScopes, updatedAt }> }`
- `PATCH /api/plugins/:id` -> body `{ enabled: boolean }` -> updates D1 `installed_plugins`, returns updated record.
- `GET /api/workspace/users` -> active members (`status = 'active'`).
- `POST /api/workspace/users` / `PATCH /api/workspace/users/:id` -> full CRUD (email unique, editable `weeklyCapacityHours`).
- `GET /api/workspace/users/:id/delete-preview` -> deterministic **Tier-3 dry-run blast radius**: `{ user, activeTaskCount, overdueP0Tasks: Task[], totalEstimatedHours, suggestedReassignees: MemberWorkload[] }`.
- `POST /api/workspace/users/:id/remove` -> body `{ mode: 'reassign_and_archive' | 'archive_only' | 'hard_delete', reassignToUserId?: string }` -> writes `audit_actions` receipt + executes atomically in D1 batch.
- `GET /api/workspace/tasks` (filters: `status`, `priority`, `assigneeId`, `overdueOnly`, `q`) -> returns tasks enriched with `isOverdue`, `daysOverdue` from `src/shared/workload.ts`.
- `POST /api/workspace/tasks` / `PATCH /api/workspace/tasks/:id` / `DELETE /api/workspace/tasks/:id` (soft-delete `record_state = 'deleted'` + writes `audit_actions` returning `auditId` for 1-click `[Undo]`).
- `GET /api/workspace/workload` -> returns `{ members: MemberWorkload[], summary: { totalActiveTasks, totalOverdue, totalOverdueP0, overloadedCount } }` computed via `src/shared/workload.ts`.
- `POST /api/workspace/undo/:auditId` -> restores previous state from `audit_actions` and sets `undone_at`.
- `POST /api/workspace/seed` (guarded to non-prod or empty DB) -> idempotent demo seed trigger calling `src/worker/db/seed.ts`.

### 5.3 UI State & Accessibility Rules
- Kanban columns (`backlog`, `todo`, `in_progress`, `in_review`, `done`) support both drag-and-drop AND an accessible status-move menu button on every card (Invariant #15).
- `DeleteMemberDialog` uses `AlertDialog`, displays the Tier-3 dry-run blast-radius list, offers *Reassign & Archive* as the safer alternative, and **never** auto-focuses the destructive confirm button.
- Every task/member click inside the Chat compact pane updates the Right Split Side-Pane live; toggling a plugin off in Marketplace immediately updates Left Rail items and shows the `"Standalone Mode"` capability pill when 0 operational plugins remain active.

## 6. Atomic Commit Sequence
- [x] **Commit 1 (WP1):** `feat(design): add OKLCH tokens, Geist typography, providers, and Layout A shell`
  - Files: `src/client/styles/tokens.css`, `src/client/providers/*`, `src/client/components/ui/*`, `src/client/components/shell/*`, `src/client/index.css`, `index.html`, `messages/*.json` (shell keys)
  - Proof: `npm run verify:fast && npm run build` passes; zero raw hex in components outside `tokens.css`.
- [x] **Commit 2 (WP2):** `feat(workspace): add ExecutivePlugin registry, Workspace Hub D1 API, and worker tests`
  - Files: `src/plugins/**`, `src/worker/workspace/service.ts`, `src/worker/routes/plugins.ts`, `src/worker/routes/workspace.ts`, `src/worker/index.ts`, `tests/worker/workspace-and-plugins.worker.test.ts`
  - Proof: `npm run test:worker` verifies plugin toggle, CRUD, relative `Overdue`, live `Team Workload %`, soft-delete + `[Undo]`, Tier-3 delete preview, and `Web Research` graceful `missing_api_key`.
- [x] **Commit 3 (WP3):** `feat(ui): implement Marketplace and unified Workspace Hub views with split pane`
  - Files: `src/client/features/marketplace/*`, `src/client/features/workspace/*`, `src/client/features/chat/ChatPlaceholderView.tsx`, `src/client/lib/api.ts`, `src/client/App.tsx`, `messages/*.json`
  - Proof: `npm run verify:fast && npm run build` passes; zero missing Paraglide translation keys between `en.json` and `tr.json`.
- [x] **Commit 4 (Final — Live Deploy + Archive):** Run `wrangler deploy`, smoke-test Workspace Hub CRUD, live Workload/Overdue math, and Marketplace toggles on the live `workers.dev` URL, archive `004-workspace-hub-and-marketplace.md`, and sync findings into Plans `005`–`007` and `docs/NOW.md`.
  - Proof: Live smoke check green (`0` console/`>=400` errors); Blind Reviewer `VERDICT: PASS`, `git status` clean, pushed to `origin/main`.

## 7. Pitfalls & Platform Guardrails
- Keep `src/client/` free of imports from `src/worker/` or `src/plugins/` server implementations (share types via `src/shared/`).
- Wrap all `setLocale()` calls strictly inside `LocaleProvider`; test that switching `TR <-> EN` never triggers `window.location.reload()`.
- Ensure Turkish strings never clip in buttons/tabs (avoid fixed widths) and respect `lang="tr"` for CSS casing & ligatures.
- Index-backed D1 queries only; never select unbounded rows without filters/limits.
- Clean up D1 state between `it()` blocks inside `tests/worker/workspace-and-plugins.worker.test.ts`.

## 8. Orchestration & Verification Checkpoints
- **WP1 (UI Foundation & Shell) || WP2 (Plugin Registry + Workspace D1 API & Worker Tests)** — disjoint files, run in parallel!
- **WP3 (Marketplace + Workspace Hub UI)** — sequential after WP1 & WP2 contracts land.
- **Checkpoint Loop:** Blind Reviewer audit after WP1+WP2 and after WP3 (`VERDICT: PASS` / `BLOCKED` -> Fix -> Re-Review until `PASS`) -> `npm run verify:fast && npm run build` -> Pre-flight sync into Plans `005`–`007` -> Archive `004`.

## 9. Completion Notes & Verified Baselines (2026-12-19)
- **Live URL:** `https://agentic-executive.cewjh-i.workers.dev` (Version ID `878de0c1-e369-4726-a20b-ed1221ecff58`, startup `85 ms`)
- **Observed Live Smoke Checks:**
  - `GET /` -> `200`, `<title>Agentic Executive</title>`
  - `GET /api/health` -> `200`, `{"ok":true,"env":"production","db":true}`
  - `GET /api/plugins` -> `200`, `3` plugins (`web-research` `missing_api_key`)
  - `GET /api/workspace/workload` -> `200`, Deniz `115%`, `2` overdue P0s, `1` overloaded
  - `GET /api/workspace/users/u-deniz/delete-preview` -> `200`, `activeTaskCount: 3`, `totalEstimatedHours: 46`, `overdueP0Tasks: 2`
  - `POST /api/workspace/tasks` -> `201` (`t-12b3461a-482`) -> `DELETE /api/workspace/tasks/t-12b3461a-482` -> `200` (soft-deleted cleanly)
- **Verified Code & Quality Baselines (sync into Plans `005`–`007` pre-flight):**
  - Shared DTOs/schemas added in `src/shared/types.ts` and `src/shared/schemas.ts` (`PluginSummary`, `DeleteUserPreview`, `WorkloadResponse`, `UndoResponse`, `CreateUserInputSchema`, `UpdateUserInputSchema`, `RemoveUserInputSchema`, `CreateTaskInputSchema`, `UpdateTaskInputSchema`).
  - `src/worker/db/queries.ts` exports `countAllUsers` (used by `POST /api/workspace/seed` prod guard).
  - `src/client/components/ui/Dialog.tsx` exports `trapFocusInContainer` reused by `AlertDialog` and `CommandPalette`.
  - `messages/en.json` & `messages/tr.json`: `185/185` exact 1:1 key parity; zero raw hex outside `src/client/styles/tokens.css` and `index.html`.
  - `biome check .`: `71` files, `0` errors, `0` warnings.
  - `vitest run`: `4/4` test files, `16/16` tests passed (`4.59s`).
  - `vite build`: Worker `2,797.10 kB` (`703.84 kB` gzip), Client `389.31 kB` (`108.81 kB` gzip).
- **Blind Reviewer Gate:** `VERDICT: PASS` (`d87c4098-315c-46c9-9e6d-8a8e4a540548`) after resolving 5 `MAJOR` + key `MINOR` findings in `286e69f`.
- **Commits:** `92addef` (WP1), `ca88efe` (WP2), `2907825` (WP3), `286e69f` (review fixes).
