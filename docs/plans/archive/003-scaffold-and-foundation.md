# Plan 003: Scaffold, Shared Core, D1 Schema & CI Foundation

## 1. Objective & Explicit Non-Goals
- **Goal:** Scaffold the single-Worker **React 19 + Vite (`@cloudflare/vite-plugin`) + Hono + Tailwind v4 + Paraglide JS v3.5.1 + Vitest 4 (`@cloudflare/vitest-plugin@^1.1.0`) + Biome** foundation, implement pure shared schemas/workload/Intl helpers and static starter skills in `src/shared/`, author the expand-contract D1 initial schema with FTS5 indexes and relative-date demo seed, **provision the single production Cloudflare stack** (D1, 2 Vectorize 768d cosine indexes, R2, AI Gateway), wire GitHub Actions Tier-1 CI + `main` deploy workflow, perform the **initial live `wrangler deploy` + `/api/health` smoke check**, and update `AGENTS.md` Section 1 commands.
- **Non-Goals (Do Not Build):**
  - No full Workspace Hub UI, Marketplace UI, KB Inspector UI, or Executive Chat UI (Plans `004`–`006`).
  - No live LLM tool loops, RAG ingestion logic, or Langfuse OTel wiring (Plans `005`–`007`).
  - No duplicate per-PR Cloudflare `previews` D1/R2/Vectorize/Workflows environments (post-v1 static `staging` only when live users or a 2nd developer arrive).

## 2. Environment & Locked Decisions
- **Local Runtime:** Node `v22.24.0`, npm `10.9.9`, Windows PowerShell 5.1, Git `2.55.0.windows.3` (`origin`: private `https://github.com/cewjh/agentic-executive.git`, branch `main`).
- **Cloudflare Account:** Authenticated account with verified access to Workers, D1, Vectorize v2, R2 (already active), Workflows, Queues, and AI Gateway.
- **Pinned Core Packages (verify exact patch on install):**
  - Runtime: `react@^19`, `react-dom@^19`, `hono@^4`, `zod@^4.1.8`, `ai@^7.1.15`, `@ai-sdk/google@^4`, `@ai-sdk/react@^4`, `@ai-sdk/provider@^4.0.22`, `agents@0.37.1`, `@cloudflare/ai-chat@0.13.0`, `@phosphor-icons/react`, `geist@1.10.0` (exact pre-1.0 pins for `agents` and `@cloudflare/ai-chat`).
  - Dev/Build/Test: `typescript`, `vite`, `@vitejs/plugin-react`, `@tailwindcss/vite`, `tailwindcss@^4`, `@cloudflare/vite-plugin`, `@inlang/paraglide-js@^3.5.1`, `@inlang/plugin-message-format@^4.5`, `wrangler@>=4.136.3`, `vitest@^4.1.0`, `@cloudflare/vitest-plugin@^1.1.0`, `@msw/cloudflare`, `@biomejs/biome` (lint + format).
- **Pre-Flight Check:** Confirm zero peer-dep conflicts across `ai@^7`, `agents@0.37.1`, `@cloudflare/ai-chat@0.13.0`, and `zod@^4` (no Zod v3 duplicate installed). Update Plans `004`–`007` if any package path or script name shifts during install.

## 3. Ruled Out (Do Not Re-Propose)
- **`@cloudflare/vitest-pool-workers`:** Superseded by `@cloudflare/vitest-plugin@^1.1.0` on Vitest 4+.
- **`workers-ai-provider` / `ai-gateway-provider`:** Deprecated Oct 21, 2026; use `createAI` from `agents/models/ai-sdk`.
- **Vercel AI SDK v6:** Incompatible with `createAI` and `@langfuse/vercel-ai-sdk@6.2.0`.
- **SSR frameworks (Next.js/`vinext`, React Router SSR, TanStack Start, Astro):** Unnecessary CPU/request overhead on Workers Free.
- **Setting `assets.directory` in `wrangler.jsonc`:** `@cloudflare/vite-plugin` populates it automatically in generated output config.
- **Setting `run_worker_first: true` globally:** Burns 100k/day Worker quota on static JS/CSS/images.
- **Remote `cdn.jsdelivr.net` plugin URL in `project.inlang/settings.json`:** Use local `./node_modules/@inlang/plugin-message-format/dist/index.js`.
- **Mixing `migrations` with declarative DO `exports` in `wrangler.jsonc`:** Keep imperative `migrations` (`new_sqlite_classes`).
- **URL `/tr/` locale prefixes & `experimentalPerLocaleBuild`:** Use cookie-first strategy and `outputStructure: "locale-modules"`.
- **Per-PR Cloudflare preview D1/R2/Vectorize/Workflows stacks in v1:** Use local Miniflare for tests + one clean production Cloudflare stack deployed iteratively from Plan `003`.
- **`saved_skills` D1 table & `/api/skills` route:** Starter skills live as a static typed list in `src/shared/skills.ts`.
- **Custom AST boundary tests or `dependency-cruiser`:** Enforce `src/shared` / `src/client` / `src/worker` forbidden imports natively via Biome `noRestrictedImports` + `overrides`.

## 4. Strict File Scope
- **Create:**
  - `package.json`, `package-lock.json`, `tsconfig.json`, `tsconfig.worker.json`, `tsconfig.test.json`, `biome.json`
  - `wrangler.jsonc`, `vite.config.ts`, `vitest.config.ts`, `index.html`, `.dev.vars.example`, `.env.example`
  - `project.inlang/settings.json`, `messages/en.json`, `messages/tr.json`
  - `scripts/setup-hooks.mjs`
  - `src/shared/types.ts`, `src/shared/schemas.ts`, `src/shared/workload.ts`, `src/shared/skills.ts`, `src/shared/i18n/format.ts`, `src/shared/constants.ts`, `src/shared/index.ts`
  - `src/shared/workload.test.ts`, `src/shared/i18n/format.test.ts`
  - `migrations/0001_initial_schema.sql`
  - `src/worker/env.ts`, `src/worker/db/seed.ts`, `src/worker/db/queries.ts`, `src/worker/index.ts`, `src/worker/agent/executive-chat-agent.ts` (minimal stub), `src/worker/workflows/kb-ingest-workflow.ts` (minimal stub)
  - `migrations/seed.sql` (idempotent relative-date SQLite seed using `date('now', '-2 days')`)
  - `tests/worker/health-and-db.worker.test.ts`
  - `src/client/main.tsx`, `src/client/App.tsx`, `src/client/index.css`
  - `.github/workflows/ci.yml`
- **Modify:**
  - `AGENTS.md` (replace Section 1 *planned* commands with exact working commands)
  - `docs/NOW.md` (post-completion update)
- **Reference Only (Do Not Edit):**
  - `docs/ARCHITECTURE.md`, `docs/DESIGN.md`, `docs/INVARIANTS.md`, `.githooks/*`, `.gitattributes`, `.gitignore`
- **Do Not Touch:** Any file outside `c:\Users\SEMIH\Desktop\dev\agentic-executive`.

## 5. Exact Contracts, Schemas & Symbols

### 5.1 `wrangler.jsonc` (Exact Late-2026 Contract)
```jsonc
{
  "$schema": "./node_modules/wrangler/config-schema.json",
  "name": "agentic-executive",
  "main": "./src/worker/index.ts",
  "compatibility_date": "2026-12-18",
  "compatibility_flags": ["nodejs_compat"],
  "upload_source_maps": true,
  "assets": {
    "not_found_handling": "single-page-application",
    "run_worker_first": ["/api/*", "/agents/*"],
    "binding": "ASSETS"
  },
  "ai": { "binding": "AI" },
  "vars": { "ENVIRONMENT": "production" },
  "durable_objects": {
    "bindings": [{ "name": "ExecutiveChatAgent", "class_name": "ExecutiveChatAgent" }]
  },
  "migrations": [{ "tag": "v1", "new_sqlite_classes": ["ExecutiveChatAgent"] }],
  "workflows": [
    { "name": "kb-ingest-workflow", "binding": "KB_INGEST_WORKFLOW", "class_name": "KnowledgeIngestWorkflow" }
  ],
  "d1_databases": [
    { "binding": "DB", "database_name": "agentic-executive-db", "database_id": "<PROD_D1_ID>", "migrations_dir": "migrations" }
  ],
  "r2_buckets": [{ "binding": "KB_BUCKET", "bucket_name": "agentic-executive-kb" }],
  "vectorize": [
    { "binding": "KB_DOCS_INDEX", "index_name": "kb-docs" },
    { "binding": "KB_MEMORIES_INDEX", "index_name": "kb-memories" }
  ]
}
```
*Note:* Provision **one clean production stack** right in Plan `003` via `wrangler d1 create agentic-executive-db`, `wrangler r2 bucket create agentic-executive-kb`, `wrangler vectorize create kb-docs --dimensions=768 --metric=cosine`, `wrangler vectorize create kb-memories --dimensions=768 --metric=cosine` (no metadata indexes needed per Invariant #2), plus AI Gateway `agentic-executive-gw`.

### 5.2 `vite.config.ts` & `project.inlang/settings.json`
- `vite.config.ts` plugin order:
  1. `agents()` (`import agents from "agents/vite"`)
  2. `paraglideVitePlugin({ project: "./project.inlang", outdir: "./src/client/paraglide", strategy: ["cookie", "localStorage", "preferredLanguage", "baseLocale"], cookieName: "PARAGLIDE_LOCALE", outputStructure: "locale-modules", emitTsDeclarations: true })`
  3. `react()` (`@vitejs/plugin-react`)
  4. `tailwindcss()` (`@tailwindcss/vite`)
  5. `cloudflare()` (`@cloudflare/vite-plugin`)
- `project.inlang/settings.json`:
```json
{
  "$schema": "https://inlang.com/schema/project-settings",
  "baseLocale": "en",
  "locales": ["en", "tr"],
  "modules": ["./node_modules/@inlang/plugin-message-format/dist/index.js"],
  "plugin.inlang.messageFormat": { "pathPattern": "./messages/{locale}.json" }
}
```

### 5.3 `vitest.config.ts`
- Vitest 4 `test.projects`:
  - `unit`: `environment: "node"`, `include: ["src/**/*.test.ts", "tests/unit/**/*.test.ts"]`, `exclude: ["**/*.worker.test.ts"]`.
  - `worker`: `plugins: [cloudflareTest({ wrangler: { configPath: "./wrangler.jsonc" } })]`, `include: ["**/*.worker.test.ts", "tests/worker/**/*.test.ts"]`, `teardownTimeout: 60_000`.
- `tsconfig.test.json` includes `"types": ["@cloudflare/vitest-plugin/types"]`.
- Worker tests import `{ env, exports }` from `"cloudflare:workers"` (`exports.default.fetch(...)`), never `cloudflare:test` `SELF` or `fetchMock`.

### 5.4 `migrations/0001_initial_schema.sql` (Exact Core Tables)
- `users`: `id TEXT PK`, `name TEXT NOT NULL`, `email TEXT NOT NULL UNIQUE`, `role TEXT NOT NULL`, `department TEXT NOT NULL`, `weekly_capacity_hours REAL NOT NULL DEFAULT 40`, `avatar_initials TEXT NOT NULL`, `status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived','deleted'))`, `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL`. Index: `idx_users_status`.
- `tasks`: `id TEXT PK`, `key TEXT NOT NULL UNIQUE` (e.g. `ENG-42`), `title TEXT NOT NULL`, `description TEXT NOT NULL DEFAULT ''`, `status TEXT NOT NULL CHECK (status IN ('backlog','todo','in_progress','in_review','done','cancelled'))`, `priority TEXT NOT NULL CHECK (priority IN ('p0','p1','p2','p3'))`, `assignee_id TEXT REFERENCES users(id)`, `estimated_hours REAL NOT NULL DEFAULT 4`, `due_date TEXT` (`YYYY-MM-DD`), `record_state TEXT NOT NULL DEFAULT 'active' CHECK (record_state IN ('active','deleted'))`, `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL`. Indexes: `idx_tasks_assignee`, `idx_tasks_status`, `idx_tasks_due_date`, `idx_tasks_record_state`.
- `installed_plugins`: `id TEXT PK` (`workspace-hub | knowledge-hub | web-research`), `enabled INTEGER NOT NULL DEFAULT 1`, `config_json TEXT NOT NULL DEFAULT '{}'`, `updated_at TEXT NOT NULL`.
- `kb_documents`: `id TEXT PK`, `doc_family_id TEXT NOT NULL`, `version_ordinal INTEGER NOT NULL DEFAULT 1`, `title TEXT NOT NULL`, `filename TEXT NOT NULL`, `mime_type TEXT NOT NULL`, `size_bytes INTEGER NOT NULL`, `r2_key TEXT NOT NULL`, `content_hash TEXT NOT NULL`, `chunk_count INTEGER NOT NULL DEFAULT 0`, `workflow_id TEXT`, `status TEXT NOT NULL CHECK (status IN ('indexing','active','superseded','deleted','failed'))`, `error_code TEXT`, `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL`. Indexes: `idx_kb_docs_status`, `idx_kb_docs_family`, `idx_kb_docs_hash`, `idx_kb_docs_workflow`.
- `kb_document_chunks`: `id TEXT PK` (`${docId}:${chunkIndex}`), `document_id TEXT NOT NULL REFERENCES kb_documents(id)`, `chunk_index INTEGER NOT NULL`, `content TEXT NOT NULL`, `heading TEXT`, `token_estimate INTEGER NOT NULL`, `status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','superseded','deleted'))`, `created_at TEXT NOT NULL`. Indexes: `idx_kb_chunks_doc`, `idx_kb_chunks_status`.
- `kb_document_chunks_fts`: `VIRTUAL TABLE USING fts5(chunk_id UNINDEXED, content, heading, tokenize='unicode61')`. **FTS5 Sync Contract (Locked):** Use **NO SQLite triggers**; all FTS5 inserts/deletes/updates are performed explicitly inside Worker `DB.batch([...])` calls so writes never duplicate or drift.
- `kb_memories`: `id TEXT PK`, `kind TEXT NOT NULL CHECK (kind IN ('fact','preference','rule','episode'))`, `content TEXT NOT NULL`, `content_hash TEXT NOT NULL`, `source TEXT NOT NULL`, `supersedes_id TEXT REFERENCES kb_memories(id)`, `conflict_with_id TEXT REFERENCES kb_memories(id)`, `status TEXT NOT NULL CHECK (status IN ('active','pending_conflict','superseded','deleted'))`, `expires_at TEXT`, `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL`, `last_used_at TEXT`. Indexes: `idx_kb_memories_status`, `idx_kb_memories_hash`, `idx_kb_memories_kind`, `idx_kb_memories_supersedes`, `idx_kb_memories_conflict`.
- `kb_memories_fts`: `VIRTUAL TABLE USING fts5(memory_id UNINDEXED, content, tokenize='unicode61')` (synced explicitly via Worker `DB.batch([...])`, **no SQLite triggers**).
- `audit_actions`: `id TEXT PK`, `entity_type TEXT NOT NULL`, `entity_id TEXT NOT NULL`, `action TEXT NOT NULL`, `previous_state_json TEXT`, `new_state_json TEXT`, `undone_at TEXT`, `summary_code TEXT NOT NULL`, `summary_params_json TEXT NOT NULL DEFAULT '{}'`, `created_at TEXT NOT NULL`. Indexes: `idx_audit_entity`, `idx_audit_created`.

### 5.5 `src/shared/` Pure Exports (ZERO React/DOM/Hono/CF Imports)
- `biome.json` `noRestrictedImports` + `overrides`: enforce natively that `src/shared/**` never imports React/DOM/Hono/CF, `src/client/**` never imports `src/worker/**` or server `src/plugins/**`, and `src/worker/**` never imports `@opentelemetry/sdk-node` or `@cloudflare/vitest-pool-workers`.
- `src/shared/skills.ts`: Static typed list `STARTER_SKILLS` (4–5 executive starter skills with `id`, `titleKey`, `promptKey`, `mode: 'instant_briefing' | 'composer_template'`, `requiredPlugins: PluginId[]`) — zero DB table or HTTP route needed.
- `src/shared/constants.ts`: `PLUGIN_IDS = ['workspace-hub', 'knowledge-hub', 'web-research'] as const`, `SUPPORTED_LOCALES = ['en', 'tr'] as const`, `EMBEDDING_MODEL = '@cf/google/embeddinggemma-2'`, `EMBEDDING_DIMENSIONS = 768`, `PRIMARY_CHAT_MODEL = 'gemini-3.5-flash-lite'`, `FALLBACK_CHAT_MODEL = '@cf/google/gemma-4-26b-a4b-it'`, `DEFAULT_WEEKLY_CAPACITY_HOURS = 40`, `DEFAULT_TASK_ESTIMATED_HOURS = 4`.
- `src/shared/workload.ts`:
  - `isTaskOverdue(task: { dueDate: string | null; status: TaskStatus }, todayISO?: string): boolean` (`todayISO` defaults to UTC `YYYY-MM-DD`).
  - `getDaysOverdue(task: { dueDate: string | null; status: TaskStatus }, todayISO?: string): number`.
  - `computeMemberWorkload(user: { id: string; weeklyCapacityHours: number }, tasks: TaskSummary[]): MemberWorkload` (`Math.round((activeHours / Math.max(1, weeklyCapacityHours)) * 100)`, `estimatedHours ?? 4`).
  - `getWorkloadBand(pct: number): 'available' | 'near_capacity' | 'overloaded' | 'critical'` (`0-74 | 75-99 | 100-110 | >110`).
- `src/shared/i18n/format.ts`: `getBcp47(locale)`, `formatDate`, `formatRelativeDays`, `formatPercent`, `formatCurrency`, `toLocaleUpper`, `toLocaleLower`, `formatTaskCount` (Turkish `"1 görev"` / `"5 görev"`, never `"5 görevler"`).
- `src/shared/schemas.ts`: Zod v4 schemas for `UserSchema`, `TaskSchema`, `PluginSchema`, `KbDocumentSchema`, `KbMemorySchema`, `KbUploadResponseSchema`, `KbIngestEventSchema`, `KbSearchRequestSchema`, `KbSearchResultSchema`, `AuditActionSchema`, `HitlDecisionSchema`, `NeutralMessageSchema` (`{ code, params }`).
- `src/worker/env.ts` & `.dev.vars.example`: Document `ENVIRONMENT` (`production | local`), `AI_GATEWAY_ID` (optional, default `"agentic-executive-gw"`), `GEMINI_API_KEY` (optional when using Gateway BYOK), `WEB_SEARCH_API_KEY` (optional; graceful degradation), and `LANGFUSE_PUBLIC_KEY` / `LANGFUSE_SECRET_KEY` / `LANGFUSE_BASE_URL` (optional; no-op when absent).

### 5.6 `package.json` Scripts
- `"prepare": "node scripts/setup-hooks.mjs"` (skips cleanly when `process.env.CI` is set; runs `git config core.hooksPath .githooks` locally)
- `"dev": "vite"`
- `"build": "vite build"`
- `"typecheck": "tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.worker.json && tsc --noEmit -p tsconfig.test.json"`
- `"lint": "biome check ."`
- `"format": "biome check --write ."`
- `"test": "vitest run"`
- `"test:unit": "vitest run --project unit"`
- `"test:worker": "vitest run --project worker"`
- `"verify:fast": "npm run typecheck && npm run lint && npm test"`
- `"db:migrate:local": "wrangler d1 migrations apply DB --local"`
- `"db:seed:local": "wrangler d1 execute DB --local --file=migrations/seed.sql"`
- `"cf-typegen": "wrangler types"`

### 5.7 Demo Seed Contract (`src/worker/db/seed.ts`)
- Idempotent seed (safe to run multiple times without duplicates).
- 4–6 realistic team members (including `Deniz` at `115%` capacity with 2 overdue P0 tasks, `Elif` at `62%`, `Mert` at `55%`, `Selin` at `78%`), 12–16 tasks spanning `backlog | todo | in_progress | in_review | done` using **relative offsets from `todayISO`** (`-2d`, `-1d`, `+1d`, `+3d`, `+7d`), 3 enabled `installed_plugins`, and initial seed metadata for Knowledge Hub (real vector indexing triggered in Plan `005`).

## 6. Atomic Commit Sequence
- [x] **Commit 1:** `chore(scaffold): initialize package.json, Vite, Wrangler, Paraglide, and Vitest 4 config`
  - Files: `package.json`, `package-lock.json`, `tsconfig*.json`, `biome.json`, `wrangler.jsonc`, `vite.config.ts`, `vitest.config.ts`, `index.html`, `.dev.vars.example`, `.env.example`, `project.inlang/settings.json`, `messages/en.json`, `messages/tr.json`, `scripts/setup-hooks.mjs`
  - Proof: `npm install` clean, `npm ls zod` shows single major Zod v4, `npm run lint` passes.
- [x] **Commit 2:** `feat(shared): add Zod v4 schemas, deterministic workload/overdue math, and Intl helpers`
  - Files: `src/shared/**`
  - Proof: `npm run test:unit` passes (edge cases: `capacity = 0`, missing `estimatedHours`, UTC midnight, Turkish `i`/`İ`/`ı`/`I` casing, `"5 görev"` pluralization).
- [x] **Commit 3:** `feat(db): add D1 initial schema with FTS5 indexes and relative-date demo seed`
  - Files: `migrations/0001_initial_schema.sql`, `migrations/seed.sql`, `src/worker/db/seed.ts`, `src/worker/db/queries.ts`
  - Proof: `npm run db:migrate:local` succeeds cleanly; idempotent seed check via `tests/worker/health-and-db.worker.test.ts`.
- [x] **Commit 4:** `feat(worker): add Hono health endpoint, agent/workflow stubs, and minimal React SPA`
  - Files: `src/worker/env.ts`, `src/worker/index.ts`, `src/worker/agent/executive-chat-agent.ts`, `src/worker/workflows/kb-ingest-workflow.ts`, `src/client/main.tsx`, `src/client/App.tsx`, `src/client/index.css`, `tests/worker/health-and-db.worker.test.ts`
  - Proof: `npm run verify:fast && npm run build` passes; `/api/health` returns `{ ok: true, env, db: true }`.
- [x] **Commit 5:** `ci(github): add Tier-1 verify and main deploy workflow plus update AGENTS.md commands`
  - Files: `.github/workflows/ci.yml`, `AGENTS.md`
  - Proof: Valid YAML syntax (PRs run `verify:fast && build`; `main`/manual runs expand-contract D1 migrate + `wrangler deploy`); `AGENTS.md` remains `< 150` lines; `npm run verify:fast` green.
- [x] **Commit 6 (Final — Provision CF + Initial Live Deploy + Archive):** Provision prod D1 (`agentic-executive-db`), Vectorize (`kb-docs`, `kb-memories`), R2 (`agentic-executive-kb`), and AI Gateway (`agentic-executive-gw`), patch real IDs into `wrangler.jsonc`, run `wrangler d1 migrations apply DB --remote` + seed `migrations/seed.sql`, run `wrangler deploy`, verify live `workers.dev` `/api/health` returns `200` with `0` console errors, archive `003-scaffold-and-foundation.md` to `docs/plans/archive/`, sync discovered IDs/versions/paths into Plans `004`–`007` and `docs/NOW.md`.
  - Proof: Live `GET /api/health` returns `{ ok: true, env: "production", db: true }`; Blind Reviewer `VERDICT: PASS`, `git status` clean, pushed to `origin/main`.

## 7. Pitfalls & Platform Guardrails
- Omit `assets.directory` from `wrangler.jsonc`; keep `run_worker_first: ["/api/*", "/agents/*"]`.
- Generate Paraglide output (`src/client/paraglide`) before running `tsc --noEmit` (Vite build or `paraglide-js compile`).
- Do **not** install Zod v3 alongside Zod v4.
- Storage isolation in `@cloudflare/vitest-plugin` is **per test file** — clean up D1 rows in `beforeEach`/`afterEach`.
- **`@cloudflare/vitest-plugin` Runtime Rules:** (1) Vitest fake timers do NOT affect SQLite `CURRENT_TIMESTAMP` — always pass JS ISO timestamps (`new Date().toISOString()`) as bound SQL parameters; (2) dynamic `import()` fails inside Worker/DO handlers during tests — use static top-level imports only.
- Run `npm run cf-typegen` after finalizing `wrangler.jsonc` bindings.
- Never commit `.dev.vars`, `.env`, or API keys; never pass `--no-verify`.

## 8. Orchestration & Verification Checkpoints
- **WP1 (Sequential foundation):** Commit 1 (`package.json`, configs, `project.inlang`, `setup-hooks.mjs`).
- **WP2 (Parallel, disjoint files):** WP2A (`src/shared/**` + unit tests) || WP2B (`migrations/` + `src/worker/db/`).
- **WP3 (Sequential integration):** Worker/Client minimal app + Worker integration test + `ci.yml` + `AGENTS.md` update.
- **Checkpoint Loop:** WP -> Read-Only Blind Reviewer (`VERDICT: PASS` / `BLOCKED`) -> Fix Implementer -> Re-Review until `PASS` -> Run `npm run verify:fast && npm run build` -> Pre-flight sync into Plans `004`–`007` -> Archive `003`.

## 9. Completion Notes & Verified Baselines (2026-12-19)
- **Live URL:** `https://agentic-executive.cewjh-i.workers.dev` (Version ID `ed48eb6f-7fcb-4ee5-9f8f-d151728237e5`)
  - `GET /api/health` -> HTTP `200`, `{"ok":true,"env":"production","db":true}`
  - `GET /` -> HTTP `200`, contains `<title>Agentic Executive</title>`
- **Provisioned Cloudflare Production Resources:**
  - D1: `agentic-executive-db` (`0df7a914-d65d-4583-a8ba-a383d3679b0f`, region `EEUR`; `0001_initial_schema.sql` + `scripts/seed.sql` applied remotely)
  - R2: `agentic-executive-kb`
  - Vectorize v2: `kb-docs` and `kb-memories` (`768d`, `cosine`)
  - AI Gateway: `agentic-executive-gw` (`authentication: true`, `cache_ttl: 0`, `collect_logs: true`, `rate_limiting_limit: 120`, sliding `60s`)
- **Verified Installed Baseline Versions (sync into Plans `004`–`007` pre-flight):**
  - `vitest@^5.1.2`, `@cloudflare/vitest-plugin@^1.13.0`, `@cloudflare/vite-plugin@^1.72.3` (`latest-1`), `@vitejs/plugin-react@^6.3.1`, `msw@^3.0.12`, `zod@^4.6.7`, `ai@^7.1.15`, `agents@0.37.1`, `@cloudflare/ai-chat@0.13.0`, `@inlang/paraglide-js@^3.5.1`, `@biomejs/biome@2.6.11`, `wrangler@^4.176.0`
- **Intentional Verified Deviations:**
  - `scripts/seed.sql` instead of `migrations/seed.sql` (`wrangler d1 migrations apply` picks up SQL files inside `migrations/`).
  - `remoteBindings: false` in `vitest.config.ts` for offline fast tests.
  - `project.inlang/cache/` added to `.gitignore` and untracked (`cff2c55`).
  - `wrangler.jsonc` includes `observability` (`enabled: true`, `logs.enabled: true`, `traces.enabled: true`).
  - `biome.json` uses recursive `**` boundary globs in all 3 `noRestrictedImports` overrides.
  - `package.json` test scripts omit `--passWithNoTests`; `src/worker/env.ts` derives `AppEnv extends Omit<Env, "ENVIRONMENT" | "AI_GATEWAY_ID">`.
  - Knowledge Hub seed metadata intentionally deferred to Plan `005` so no orphan `kb_documents`/`kb_memories` rows exist without real R2 objects.
  - `AIChatAgent<Env>` + `GenerateTextOnFinishCallback<ToolSet>` used to match `@cloudflare/ai-chat@0.13.0` + AI SDK v7 types (`chatRecovery` enabled by default).
  - Elif workload comment in `scripts/seed.sql` corrected to `63%` (`Math.round((25/40)*100)`).
- **Blind Reviewer Gate:** `VERDICT: PASS` (0 `BLOCKER`, 0 `MAJOR`).
