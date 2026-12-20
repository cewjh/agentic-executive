# Architecture — Agentic Executive

> Status: **Locked (Pre-Scaffold, Dec 2026)** · Companion docs: [`NOW.md`](./NOW.md) · [`INVARIANTS.md`](./INVARIANTS.md) · Design & i18n spec: [`DESIGN.md`](./DESIGN.md).

## 1. System Overview

**Agentic Executive** is an LLM-first, multimodal, tool-calling executive assistant chatbot ("company Swiss-Army knife") deployed as a **single Cloudflare Worker**. Standalone (0 plugins enabled), it operates as a sharp executive chatbot. Its full leverage comes from enabling modular plugins in an in-app **Marketplace**, backed by rich pre-seeded companion experiences and honest, risk-tiered Human-in-the-Loop (HITL) controls.

```mermaid
flowchart TD
  User["Executive User (Browser)"] --> SPA["React 19 + Vite SPA (Static Assets)"]
  SPA -->|"HTTPS / WebSocket"| Worker["Single Cloudflare Worker (Hono + AIChatAgent DO)"]
  Worker --> Router["createAI (agents/models/ai-sdk) + AI Gateway"]
  Router -->|"Primary (Demo / Non-Confidential)"| Gemini["gemini-3.5-flash-lite (BYOK /google-ai-studio)"]
  Router -->|"Fallback (ZDR, 10k Neurons/day)"| Gemma["@cf/google/gemma-4-26b-a4b-it (Workers AI)"]
  Worker --> Plugins["Typed ExecutivePlugin Registry (D1 enabled state)"]
  Plugins --> P1["Workspace Hub (Unified Tasks + Team)"]
  Plugins --> P2["Knowledge Hub (Documents + Memories)"]
  Plugins --> P3["Web Research (env.AI.websearch BYOK)"]
  P1 --> D1["Cloudflare D1 + FTS5 (BM25)"]
  P2 --> D1
  P2 --> VDocs["Vectorize: kb-docs (768d)"]
  P2 --> VMem["Vectorize: kb-memories (768d)"]
  P2 --> R2["Cloudflare R2 (Raw PDFs / Images)"]
  P2 --> WF["Cloudflare Workflows + env.AI.toMarkdown()"]
  WF --> Embed["@cf/google/embeddinggemma-2 (Locked 768d)"]
  Embed --> VDocs
  Embed --> VMem
  Worker -->|"OTLP immediate + ctx.waitUntil"| Langfuse["Langfuse JS v6 / langfuse-lite (Local)"]
```

## 2. Product, UX & Marketplace Architecture

### 2.1 Structured-Hybrid Chat & GenUI
- **Core paradigm:** Structured-Hybrid Chat — chat drives intent and orchestration, paired with **inline handcrafted Level-1 Tool-Bound Static GenUI** React cards (`<TaskCard />`, `<TeamWorkloadCard />`, `<ApprovalCard />`, `<KnowledgeIngestCard />`), inspectable companion views, and 1-tap reusable **Skills / Executive Briefings** (e.g., weekly standup brief, overdue P0 triage) to eliminate the blank-cursor problem.
- **No layout drift:** Core entities, navigation, and approval controls stay fixed to preserve spatial muscle memory and auditability.
- **Read-only GenUI (`render_ui` tool + `json-render`):** Read-only executive visuals (KPIs, `BarChart`, `DonutChart`, `DataTable`, `Callout`, interactive `TaskItem` rows) are emitted through the Zod v4 schema-enforced **`render_ui`** Tier-0 tool (native function-calling constrained decoding on Gemini & Gemma 4), compiled via `compileRenderUiSpec` (`src/shared/genui-catalog.ts`), and rendered by `@json-render/react@0.24.0` (`<Renderer />` wrapped in `normalizeExecutiveSpec` + `SpecErrorBoundary` to gracefully heal legacy inline specs). Mutating / HITL flows remain strictly server-enforced Level-1 GenUI cards, and silent read tools like `workspace_search` appear only in `ActivityTracePill` (never dumping unsolicited task cards).

### 2.2 Real-Time Agentic Status Streaming
Replace static "Typing..." spinners with semantic, phase-accurate live status (`Düşünüyor...` → `Kullanıcılar taranıyor...` → `Görevler güncelleniyor...` → `Bilgi merkezi güncelleniyor...`):
- **Vercel AI SDK v7 `ToolUIPart` 7-state lifecycle:** `input-streaming`, `input-available`, `approval-requested`, `approval-responded`, `output-available`, `output-error`, `output-denied`.
- **`ReasoningUIPart` (`sendReasoning: true`):** Streams thinking summaries while active, then auto-collapses into a compact expandable pill (`✓ N işlem tamamlandı · Xs`).
- **Custom transient status parts:** `createUIMessageStream` with `writer.write({ type: 'data-status', ..., transient: true })` streams intermediate labels without bloating persisted DB message history.
- **Honest async ingestion progress:** Cloudflare **`WorkflowInstance.subscribe()`** SSE streams real step events (`step_started`, `step_completed`, `step_errored`, `workflow_completed`) with cursor resume — zero polling, zero fake timers.
- **UI acceleration:** Copy-paste **Vercel AI Elements** primitives (shadcn/ui) may be adapted during UI build.

### 2.3 In-App Marketplace (3 Orthogonal Plugins)
Day 1 uses a **typed TypeScript `ExecutivePlugin` contract** stored in D1 (`installed_plugins` table). At turn time, only enabled plugin tools are merged into the active tool set (~8–12 cleanly namespaced, intent-shaped tools). An external MCP client bridge (`agents` SDK) can be added later for third-party servers.

| Plugin | Default State | Scope & UX |
| :--- | :---: | :--- |
| **Workspace Hub** (`workspace_*`) | Enabled (toggleable) | **Single unified companion app** combining Tasks (Kanban/List), Team/Users/Roles, Workload & Assignments with rich pre-seeded demo data and full CRUD UI. ~6–8 intent-shaped tools prevent cross-plugin split-brain and orphaned P0 tasks while cutting round-trips ~48%. |
| **Knowledge Hub** (`kb_*`) | Enabled (toggleable) | **Two-Surface UX:** Chat-first file drop and fact dictation (`"Remember..."`) plus a lightweight **KB Inspector** drawer/tab separating **`kb_documents`** (file-backed, chunked, versioned) from **`kb_memories`** (atomic rules/facts with history and conflict status). |
| **Web Research** (`web_*`) | Enabled (toggleable) | External search via Cloudflare `env.AI.websearch()` (AI Gateway BYOK, e.g., Exa/Linkup/Tavily free tier). Uses **graceful degradation**: runs automatically when a search API key secret is configured; otherwise surfaces a clean `"API key required"` state without breaking the app. |

### 2.4 4-Tier Risk-Based HITL Policy
Telemetry shows users reflexively rubber-stamp ~97% of individual tool dialogs while actively scrutinizing plan-level previews (~39% rejection/edit rate). **Enforcement lives deterministically in server/tool policy code — never in system prompts alone.**

| Tier | Trigger Conditions | Runtime & UX Behavior |
| :--- | :--- | :--- |
| **Tier 0 — Read / Search** | Queries, RAG lookup, workload analysis | Auto-run silently; compact collapsible tool badge. |
| **Tier 1 — Single Reversible Write** | Clear, single-entity write with soft-delete (e.g., create/move/soft-delete task) | Execute immediately + inline result card with 1-click **`[Undo]`**. Zero friction. |
| **Tier 2 — Ambiguous / Batch / Multimodal** | Whiteboard photo → 6 tasks, bulk cleanup, conflicting KB fact | Single inline editable **Plan / Impact Preview Card** (checkboxes + diff + apply selected). |
| **Tier 3 — Irreversible / Cascading** | Deleting a user owning P0 tasks, permanent purge, high blast radius | Blocking **Decision-Grade Card** backed by server-side dry-run impact counts + safer alternative action (e.g., *Reassign & Archive*). |

### 2.5 Multimodal Executive Workflows
Pipeline: **Observe → Extract → Preview/Verify → Commit**
- Whiteboard / sticky-note photo → batch task creation preview card (flagging unreadable handwriting).
- Org-chart / roster screenshot or PDF → member diff table against Workspace Hub.
- Invoice / policy PDF → instant visual Q&A + 1-click async KB ingestion.
- Dashboard anomaly screenshot → contextual P1 triage task assigned to the relevant owner.
- **Token hygiene:** Strip/replace old raw base64 image payloads in multi-turn history after initial analysis (saves ~50–65% multimodal token burn).

## 3. Technical Stack (Dec 2026 Verified)

- **Hosting & Bundling:** Single Cloudflare Worker (`compatibility_date >= "2026-08-04"`, auto-enables `nodejs_compat` + `nodejs_compat_v2`, 64 MiB uncompressed bundle limit) + Workers Static Assets (`not_found_handling: "single-page-application"`, `run_worker_first: ["/api/*", "/agents/*"]`).
- **Frontend:** **React 19 + Vite (`@cloudflare/vite-plugin`)** + Tailwind v4 / handcrafted components (visual system & TR/EN i18n specified in [`DESIGN.md`](./DESIGN.md)).
- **Backend / API:** **Hono** inside the single Worker alongside Durable Object exports.
- **Agent Runtime & SDKs (Pin Exact Pre-1.0 Versions!):**
  - **Vercel AI SDK v7:** `ai@^7.1.15`, `@ai-sdk/google@^4`, `@ai-sdk/react@^4`.
  - **Cloudflare Agents SDK:** `agents@0.37.1` (`createAI` from `agents/models/ai-sdk`, `AIChatAgent` on DO SQLite) + `@cloudflare/ai-chat@0.13.0`.
- **Cloudflare Account Status (Verified via MCP):** Workers, D1, Vectorize v2, **R2 (already active)**, Workflows, Queues, and AI Gateway are all accessible on the authenticated Cloudflare account.

## 4. LLM, Multimodal & Embedding Economics

- **Routing:** `createAI` (`agents/models/ai-sdk`) + **Cloudflare AI Gateway** (Free tier). Gemini routes via `@ai-sdk/google` to AI Gateway's **provider-native `/google-ai-studio` endpoint (BYOK)** so native PDF/Office inputs and tool schemas bypass `/compat` translation quirks.
- **Chat / Agentic / Multimodal Models:**
  - **Primary (Demo / Non-Confidential):** **`gemini-3.5-flash-lite`** (~10–15 RPM / 250K TPM / 500 RPD Free Tier; observed ~200 agentic turns/day). *Privacy note:* Unpaid Gemini API uses prompts for training/human review and excludes EEA/UK/CH end-users — upgrade to \$5 Prepay Tier 1 before real confidential/EEA production use.
  - **Fallback (ZDR):** **`@cf/google/gemma-4-26b-a4b-it`** (Workers AI Free 10,000 Neurons/day, 300 RPM, 256K context, vision + tools, ~161 agentic turns/day). Due to open serving issue `cloudflare/ai#561`, always stream (`stream: true`), use `tool_choice: "auto"`, validate tool JSON with Zod + 1 retry, and give generous `max_completion_tokens`.
  - **Optional text-only fast model:** `@cf/zai-org/glm-4.7-flash` (~202 agentic turns/day, no vision).
- **Single Locked Embedding Model (NEVER fall back between embedding models):**
  - **`@cf/google/embeddinggemma-2`** (Workers AI, native **768d**, 8,192 ctx, 100+ languages EN+TR — TR-TEB **64.29** beating BGE-M3 and Qwen3-0.6B, native multimodal text+code+image+audio+video, ZDR, **154 Neurons / 1M tokens** ≈ 12,987 500-token chunks per 1,000 Neurons).
  - **Mandatory prefixes:** Asymmetric RAG query = `task: search result | query: {q}`, document = `title: {title || "none"} | text: {chunk}`; symmetric memory dedup = `task: sentence similarity | query: {fact}`; **NO prefix on media**.
  - **Hybrid compensation:** Weak spot on English financial dense QA (`FiQA2018`: 32.33) is offset by **D1 FTS5 (BM25) + Vectorize Reciprocal Rank Fusion (RRF)** and optional `@cf/baai/bge-reranker-base`.

## 5. Data, Dual-Index Vectorize, RAG & Conflict Detection

### 5.1 Storage Split
- **Cloudflare D1 (+ FTS5):** Companion app entities (Tasks, Users, Assignments), Marketplace `installed_plugins`, `kb_documents`, `kb_memories`, chunk ID mappings, soft-delete tombstones, and FTS5 BM25 indexes. Always index foreign keys and `WHERE`/`JOIN` columns (Free daily read/write caps are hard-enforced).
- **Cloudflare Vectorize v2 (2 Separate Indexes, $0 extra index cost):**
  - `kb-docs` (asymmetric doc chunks, 300–600 tokens, `topK: 8`).
  - `kb-memories` (symmetric executive facts/rules, `topK: 5`).
  - Queried in parallel via `Promise.all`; keeps `namespace` free for future workspace/tenant isolation.
- **Cloudflare R2:** Raw binary storage for uploaded PDFs, Office docs, and images. Store only R2 object keys in D1 / DO SQLite — never raw binaries/base64 blobs.
- **Async Ingestion Pipeline (Cloudflare Workflows + `env.AI.toMarkdown()`):**
  - `extract` (`env.AI.toMarkdown()` runs off-Worker, <1ms Worker CPU; free for PDF/DOCX/XLSX/CSV/HTML/XML/ODF; **note `.pptx` is unsupported** — scope UI or route natively to Gemini) → `chunk` (300–600 tokens) → `embed` batch (`@cf/google/embeddinggemma-2`) → `upsert` (`kb-docs`) → `finalize` (D1 `status = 'active'` + FTS5 insert). Each step gets its own 10ms Free CPU budget.

### 5.2 Zero-Zombie Lifecycle Integrity (No Vectorize Hard Filters)
- Semantic/category hard metadata filters are **NOT** used in Vectorize queries (protects agent recall).
- **Write path:** Update D1 authority row first (`status = 'deleted' | 'superseded'`, keeping full text for `[Undo]`) → physically delete vectors via `deleteByIds()`.
- **Read path:** Over-fetch from Vectorize (`topK: k + 5`) with **no metadata filter**, then hydrate text from D1 using `WHERE id IN (...) AND status = 'active'`. Guarantees **0ms consistency** across Vectorize's async WAL window (median <30s, p99 <2 min).

### 5.3 4-Step Memory Conflict Detection (Mem0 v3-Informed)
1. **Hash Fast-Path (D1, ~2 ms, $0):** Normalized SHA-256 match against active `kb_memories` → `NOOP`.
2. **Hybrid Candidate Blocking (~60 ms):** Embed with `task: sentence similarity | query: {fact}` → parallel `kb-memories` (cosine ≥ `0.60`) + D1 FTS5 top-5 lexical match → hydrate active candidates from D1.
3. **Zero-Candidate Fast-Path (~70–85% of writes, $0 LLM):** `ADD` immediately + inline `[Undo]` card.
4. **Selective LLM Reconciliation (only when candidates exist):** Capable model (never a nano classifier) returns structured decision:
   - `NOOP` (paraphrase duplicate)
   - `ADD` (related but non-conflicting)
   - `SUPERSEDE` (explicit override intent → insert new row with `supersedes_id`, mark old `superseded`, `deleteByIds([old])` + `upsert([new])`, `[Undo]`)
   - `CONFLICT` (direct contradiction without explicit override intent → **never silently overwrite**; render inline HITL card: `[Replace Old] [Keep Both] [Cancel]`).

## 6. Observability, Testing, Evals & CI/CD

- **Observability — Langfuse JS v6:** `@langfuse/otel`, `@langfuse/tracing`, `@langfuse/vercel-ai-sdk@6.2.0`, `@langfuse/client@6.2.0` (legacy `POST /api/public/ingestion` shut down Nov 16, 2026). On Workers, use **`BasicTracerProvider`** + `LangfuseSpanProcessor({ exportMode: "immediate", compression: "none" })` + **`ctx.waitUntil(forceFlush())`** (end stream spans in `onEnd`/`onError` before flush). Local dev uses **`langfuse-lite`** (zero-Docker SQLite emulator) to save the 50k units/mo Cloud Hobby quota.
- **Static & Boundaries:** `tsc --noEmit` + **Biome** (`noRestrictedImports` + `overrides` enforcing `src/shared` / `src/client` / `src/worker` forbidden imports natively — no custom AST boundary script).
- **Tier 1 (Every PR, 5–15s, $0, Offline):** `Vitest 4` + **`@cloudflare/vitest-plugin@^1.1.0`** + `@msw/cloudflare` + AI SDK `MockLanguageModelV4` (tool schemas, HITL state machine, plugin toggles, D1/Vectorize lifecycle hydration; pass JS ISO timestamps as bound SQL params and use static top-level imports).
- **Tier 2/3 (Lean v1 Pure-TS Evals + Smoke E2E):**
  - **Pre-deploy Golden Evals (`dataset.runExperiment()`):** `@langfuse/client@6.2.0` (`evals/experiments/run.ts`, run manually or on prompt/RAG PRs via `langfuse/experiment-action@v1.0.14`) — **15–25 error-driven golden cases** + **10–15 paired adversarial & benign look-alike security cases** graded by **binary `PASS/FAIL` end-state code graders** + a **~25-line Gemini Faithfulness/Hallucination judge**.
  - **Browser Smoke E2E:** **5–10 thin Playwright journeys** + `@axe-core/playwright` (Light/Dark, TR/EN zero-reload WS preservation, core Workspace/KB/HITL paths).
  - **Post-v1 / Optional:** `Promptfoo redteam` automated CI scanner, Langfuse Managed Online Evaluators (enable via UI once live traffic exists), and a dedicated static `staging` environment.
- **CI/CD (Direct-to-Cloudflare Iterative Deploy from Plan `003`):** Single clean production Cloudflare stack (D1, Vectorize `kb-docs`/`kb-memories`, R2, AI Gateway). GitHub Actions (`cloudflare/wrangler-action@v4`) runs Tier-1 `verify:fast && build` on PRs; `main` / manual runs expand-contract D1 migrations → `wrangler deploy` → live smoke check.

## 7. Ruled Out (Do Not Re-Propose)

| Rejected Option | Reason |
| :--- | :--- |
| **Google A2UI** | Pins `zod@^3.25.76` (collides with Zod v4), 97.4 kB min+gzip `web_core`, no Vercel AI SDK adapter, `MALFORMED_FUNCTION_CALL` risk on fast models. |
| **Mastra** | Workers AJV `new Function()` friction, bundle bloat, duplicates Workflows/D1/Hono. |
| **LangGraph.js** | TCP checkpointer hangs on Workers (`pg`/`redis`), heavy boilerplate for this product. |
| **OpenAI Agents SDK (TS)** | Experimental Workers tracing (`AsyncLocalStorage`), no outbound WS, OpenAI bias. |
| **Google ADK (TS)** | Node/Cloud Run target, Vertex/A2A centric, poor Workers AI fallback ergonomics. |
| **VoltAgent** | No WebSocket streaming or MCP support on Cloudflare Workers. |
| **LlamaIndex.TS** | Heavy Node document loaders; redundant alongside `toMarkdown()` + Vectorize. |
| **Vercel AI SDK v6** | Incompatible with Cloudflare `createAI` and `@langfuse/vercel-ai-sdk@6.2.0`. |
| **Evalite** | Officially deprecated and archived on 2026-11-09. |
| **DeepEval Python sidecar** | Unnecessary polyglot (`uv` + `pytest`) friction in a pure TypeScript repo. |
| **Split Task & User apps** | Doubles cross-plugin tool hops and causes orphaned referential state. |
| **Internal MCP mesh (Day 1)** | Unnecessary JSON-RPC/HTTP overhead for first-party tools in one Worker isolate. |
| **Vectorize metadata-only soft-deletes** | Missed filter leaks zombie data and wastes scarce 5M stored-dim Free quota. |
| **Silent LLM memory overwrite (Mem0 v1/v2)** | Degraded LoCoMo/LongMemEval scores by 20–26 pts vs selective reconciliation. |
| **Base64 binaries in D1 / DO SQLite** | Breaks SQLite design limits; R2 is already active on this account. |
| **OpenTelemetry `NodeSDK` in Workers** | Targets Node.js 22+ and fails/bloats V8 isolates. |
| **`@cloudflare/vitest-pool-workers`** | Superseded by `@cloudflare/vitest-plugin` on Vitest 4+. |
| **Lefthook on Windows** | Global `core.hooksPath` conflicts and Windows EDR quarantining Go binaries. |
| **`Promptfoo redteam` automated CI (v1)** | High token cost ($61–$1,239/run), slow, and over-refusal blindness; use paired adversarial/benign golden cases in v1. |
| **Automated Langfuse Online Evaluators (v1)** | Zero signal before live traffic; enable post-v1 via Langfuse UI. |
| **Per-PR Cloudflare preview DBs (v1)** | Cloudflare doesn't auto-isolate D1/R2/Vectorize/Workflows; use local Miniflare + single prod stack (add static `staging` post-v1). |
| **`happy-dom` + RTL / `fast-check` (v1)** | `happy-dom` CVE history & duplicates Playwright; unnecessary overhead for solo v1. |
| **`saved_skills` D1 table & `/api/skills`** | Static typed list in `src/shared/skills.ts` covers 4–5 starter skills with zero DB boilerplate. |

## 8. Milestone Roadmap

1. **M1 — Repo Harness & Architecture Bootstrap (Complete):** Git hygiene, hooks, `AGENTS.md`, `docs/{NOW,ARCHITECTURE,INVARIANTS}.md`, `.agents/skills/*`, private GitHub repo.
2. **M2 — UI/UX Design System & TR/EN i18n Spec (Complete):** Nordic Slate Light + Obsidian Command Dark, Precision Teal accent, `Geist` + `Geist Mono`, Layout A, deterministic Workload/Overdue math, and `Paraglide JS v3.5.1` in [`DESIGN.md`](./DESIGN.md).
3. **M3 — Zero-History Implementation Plans & Build (Planned under `docs/plans/active/`):**
   - `003-scaffold-and-foundation.md` — Scaffold, `src/shared/` (incl. static `skills.ts`), D1+FTS5 schema & seed, Biome boundaries, prod CF provisioning, CI & initial live `wrangler deploy`
   - `004-workspace-hub-and-marketplace.md` — OKLCH shell, `LocaleProvider`, `ExecutivePlugin` registry, Marketplace, Workspace Hub & live deploy
   - `005-knowledge-hub-and-workflows.md` — R2 uploads, `KnowledgeIngestWorkflow` + SSE, dual Vectorize RRF, 4-step conflict detection, KB Inspector & live deploy
   - `006-agent-core-hitl-and-genui.md` — `AIChatAgent` DO, `createAI`, 11 tools, deterministic 4-tier HITL, live traces, Executive Chat UI & live deploy
   - `007-observability-evals-and-live-ship.md` — Langfuse JS v6 / `langfuse-lite`, lean TS Golden Experiments (code graders + paired security + thin Gemini Faithfulness judge), thin Playwright/`axe-core` E2E & final live verification
