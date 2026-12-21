# Agentic Executive

[![CI](https://github.com/cewjh/agentic-executive/actions/workflows/ci.yml/badge.svg)](https://github.com/cewjh/agentic-executive/actions/workflows/ci.yml)
[![Golden Evals](https://github.com/cewjh/agentic-executive/actions/workflows/evals.yml/badge.svg)](https://github.com/cewjh/agentic-executive/actions/workflows/evals.yml)
[![Live Demo](https://img.shields.io/badge/Live_Demo-Workers_Edge-16a34a)](https://agentic-executive.cewjh-i.workers.dev)
[![Stack](https://img.shields.io/badge/AI_SDK_v7_%7C_Agents_SDK-Cloudflare_Workers-09090B)](./wrangler.jsonc)

Production-oriented, multimodal **agentic executive assistant** deployed as a **single Cloudflare Worker**. Built around a durable 50-step `AIChatAgent` Durable Object runtime, deterministic 4-tier server-side HITL approval gates, prompt-cache-safe dynamic Agentic RAG with zero-zombie dual-index Vectorize hydration and 4-step memory reconciliation, schema-enforced read-only `render_ui` GenUI, and Workers-native Langfuse JS v6 OpenTelemetry observability.

> **Try Live (zero account required):** Open [agentic-executive.cewjh-i.workers.dev](https://agentic-executive.cewjh-i.workers.dev) — every visitor receives an isolated, freshly seeded anonymous **`96h` demo workspace** (signed `__Host-ae_ws` cookie, `12` tasks / `4` members with `Deniz Kaya` overloaded at `115%` and `2` overdue P0s, `50/day` chat & `5/day` upload quotas), instant zero-reload **`EN` / `TR`** localization (`385/385` Paraglide keys), **`Nordic Slate Light` / `Obsidian Command Dark`** OKLCH themes, the **`Standard` / `ZDR`** privacy routing toggle, and the in-app **Marketplace** (disabling operational plugins transitions cleanly into **Standalone Mode**).

<p align="center">
  <img src="./docs/assets/agent-chat-genui-hero.png" alt="Agentic Executive live Nordic Slate Light chat answering a natural executive prompt in 6 steps with an inline dashboard showing 3 KPI tiles (2 overdue P0s, 124h total load, 9 active tasks), workload BarChart (Deniz 115%, Selin 78%, Elif 63%, Mert 55%), and task status DonutChart" width="100%" />
</p>

---

## Agentic Runtime & Orchestration Architecture

Rather than wrapping a single prompt around thin tool stubs, **Agentic Executive** separates **orchestration**, **policy enforcement**, **memory/retrieval integrity**, **presentation**, and **telemetry** into deterministic server-side layers inside one Cloudflare Worker isolate.

```mermaid
flowchart LR
  SPA["React 19 SPA\n(Chat + GenUI + Companion Hubs)"]
  DO["ExecutiveChatAgent DO\n(AI SDK v7 · 50-Step Loop · Tier 0–3 HITL)"]
  EDGE["Single Cloudflare Worker\n(Hono API + Static Assets)"]
  GW["createAI + AI Gateway\n(Primary / ZDR Fallback)"]
  MODELS["gemini-3.5-flash-lite\n/ @cf/google/gemma-4-26b-a4b-it"]
  PLUGINS["ExecutivePlugin Registry\n(13 Plugin Tools · D1 Enabled State)"]
  WS["Workspace Hub\n(D1 · Serial Queue · Counters)"]
  KB["Knowledge Hub\n(D1 FTS5 · Vectorize · R2 · Workflows)"]
  WEB["Web Research\n(AI Web Search BYOK)"]
  UI["render_ui\n(@json-render/react Spec)"]
  LF["Langfuse JS v6\n(fetch OTLP / langfuse-lite)"]

  SPA <-->|"WSS (/agents/*)"| DO
  SPA -->|"HTTPS (/api/*)"| EDGE
  EDGE --> WS
  EDGE --> KB
  EDGE --> PLUGINS
  DO --> GW
  GW --> MODELS
  DO --> PLUGINS
  DO --> UI
  PLUGINS --> WS
  PLUGINS --> KB
  PLUGINS --> WEB
  DO -. "Async OTLP/JSON via ctx.waitUntil" .-> LF
```

### 1. Durable Multi-Step Loop & Live Phase Telemetry

- **Durable Object runtime ([`executive-chat-agent.ts`](./src/worker/agent/executive-chat-agent.ts)):** Runs `ExecutiveChatAgent` on `@cloudflare/ai-chat@0.13.0` (`chatRecovery` enabled by default, `60_000 ms` stream stall timeout) and persists `locale`, `replyLanguageMode`, and `privacyMode` directly in DO state — zero `AsyncLocalStorage` reliance across WebSocket frames.
- **Safe 50-step execution (`MAX_AGENT_STEPS = 50`):** `prepareAgentStep` ([`prompts.ts`](./src/worker/agent/prompts.ts)) intercepts the final safety-cap step with `toolChoice: "none"` while keeping tool declarations intact (preserving Gemini and Workers AI Gemma 4 tool-history compatibility), guaranteeing a concise final synthesis instead of silently stopping on a tool call.
- **Semantic streaming telemetry:** Uses `createUIMessageStream` to emit transient `data-status` phase labels (`trace_thinking`, `trace_tool`, `trace_synthesizing`) without bloating persisted DO history, paired with `sendReasoning: true` (`ReasoningUIPart`) and Vercel AI SDK v7's 7-state `ToolUIPart` lifecycle rendered in collapsible `ActivityTracePill` badges.

### 2. Dynamic `ExecutivePlugin` Surface (`14` Intent-Shaped Tools + Standalone Mode)

At turn start, [`registry.ts`](./src/plugins/registry.ts) reads `installed_plugins` from D1 and dynamically mounts only enabled plugin tools into the active `ToolSet` alongside the presentation tool `render_ui`:

| Plugin / Layer | Tools (`14` Total) | Key Design Property |
| :--- | :--- | :--- |
| **Workspace Hub** (`workspace_*`) | `workspace_search`, `workspace_get_member_workload`, `workspace_upsert_task`, `workspace_manage_member`, `workspace_bulk_reassign`, `workspace_bulk_update_tasks`, `workspace_bulk_create_tasks`, `workspace_delete_preview` | Unified Tasks + Team domain prevents split-brain state; per-turn `createSerialQueue()` + atomic D1 `counters` sequence ([`workspace-tools.ts`](./src/worker/agent/tools/workspace-tools.ts), [`0003_task_key_counter.sql`](./migrations/0003_task_key_counter.sql)). |
| **Knowledge Hub** (`kb_*`) | `kb_search`, `kb_save_memory`, `kb_delete_item`, `kb_ingest_attachment` | Separates versioned documents (`kb-docs`) from atomic facts/rules (`kb-memories`); triggers durable async ingestion Workflows. |
| **Web Research** (`web_*`) | `web_search` | Uses graceful degradation — returns `{ unavailable: true, reasonCode: "missing_api_key" }` cleanly when `WEB_SEARCH_API_KEY` is unset. |
| **Read-Only GenUI** | `render_ui` | Flat, non-recursive Zod v4 schema compiled into `@json-render/core` `Spec` for KPIs, charts, tables, callouts, and inspectable task rows. |

Disabling all operational plugins transitions the chat cleanly into **Standalone Mode**, stripping workspace/KB context and tools from the prompt.

### 3. Deterministic 4-Tier Server-Side HITL Policy

Approval policy is enforced deterministically in server code via AI SDK v7 `toolApproval` ([`hitl-policy.ts`](./src/worker/agent/hitl-policy.ts)) — **never** by system-prompt wording alone:

| Tier | Policy Decision | Tools / Triggers | Runtime & UX Contract |
| :--- | :--- | :--- | :--- |
| **Tier 0 — Read / Search / Visual** | `not-applicable` | `workspace_search`, `workspace_get_member_workload`, `workspace_delete_preview`, `kb_search`, `web_search`, `render_ui` | Auto-runs silently; surfaces inside collapsible `ActivityTracePill`. |
| **Tier 1 — Single Reversible Write** | `approved` | `workspace_upsert_task`, `workspace_manage_member` (non-remove), `kb_save_memory`, `kb_ingest_attachment`, `kb_delete_item` (`memory`) | Executes immediately with soft-delete/audit record and 1-click `[Undo]` receipt. |
| **Tier 2 — Batch / Ambiguous / Unknown** | `user-approval` | `workspace_bulk_reassign`, `workspace_bulk_update_tasks`, `workspace_bulk_create_tasks`, unknown tools *(fail-closed)* | Pauses on an editable plan preview card (`PlanPreviewCard`) before executing. |
| **Tier 3 — Irreversible / Cascading** | `user-approval` | `workspace_manage_member` (`action: "remove"`), `kb_delete_item` (`itemType: "document"`) | Blocks on `DestructiveImpactCard` backed by server-side dry-run blast-radius counts (`getUserDeletePreview` / `chunk_count`). |

<p align="center">
  <img src="./docs/assets/agent-hitl-guardrail.png" alt="Obsidian Command Dark Tier 3 HITL blocking card after dry-run impact preview (3 active tasks, 2 overdue P0s ENG-42 and ENG-47) requiring explicit user confirmation before removing Deniz Kaya and reassigning open tasks to Elif Demir" width="100%" />
</p>

### 4. Agentic RAG, Prompt-Cache-Safe Manifest & 4-Step Memory Reconciliation

- **Prompt-cache-safe dynamic KB manifest ([`manifest.ts`](./src/worker/kb/manifest.ts), [`summarizer.ts`](./src/worker/kb/summarizer.ts)):** During async `KnowledgeIngestWorkflow` ingestion, a single `summarize-document` step generates a `<= 220`-char plain-text summary (via `streamText` for Gemma 4 safety; never fails ingestion on error). At chat turn start, a single indexed D1 `db.batch()` loads up to `25` active doc summaries and `15` active `rule`/`preference` core memories in parallel with plugin resolution. The block is appended at the **very end of the system prompt** (preserving LLM prefix prompt caching), gated behind `knowledge-hub` enablement, sanitized of control chars and angle brackets, and fenced inside `<knowledge_hub_inventory untrusted="true">`.
- **Zero-zombie dual-index hybrid retrieval ([`retrieval.ts`](./src/worker/kb/retrieval.ts), [`embeddings.ts`](./src/worker/kb/embeddings.ts)):** Locked to `@cf/google/embeddinggemma-2` (`768d`) with mandatory asymmetric/symmetric prefixes (`task: search result | query:` / `title: ... | text:` for `kb-docs`; `task: sentence similarity | query:` for `kb-memories`; **no prefix on media**). Queries run Vectorize (no semantic hard-filters) and D1 FTS5 BM25 in parallel, fuse with Reciprocal Rank Fusion (`k = 60`), over-fetch `topK + 5`, and hydrate strictly `WHERE status = 'active'` from D1 for `0 ms` consistency across Vectorize's async WAL window.
- **4-step Mem0-v3-informed memory reconciliation ([`conflicts.ts`](./src/worker/kb/conflicts.ts)):**
  1. **Hash fast-path (D1, `$0`):** Normalized `tr-TR` SHA-256 match → `NOOP`.
  2. **Hybrid candidate blocking:** Parallel `kb-memories` cosine `>= 0.60` + D1 FTS5 top-5 → active D1 hydration.
  3. **Zero-candidate fast-path (`$0` LLM):** No candidates → immediate `ADD` with `[Undo]`.
  4. **Selective LLM reconciliation:** Structured Zod output (`NOOP` | `ADD` | `SUPERSEDE` | `CONFLICT`); parse/target/network errors fail safe to `CONFLICT` so contradictory memories are **never silently overwritten**.
- **Async durable ingestion ([`kb-ingest-workflow.ts`](./src/worker/workflows/kb-ingest-workflow.ts)):** `extract-markdown` (`env.AI.toMarkdown()`, off-Worker `<1 ms` CPU) → `chunk-content` (`300–600` tokens, `60` overlap) → `summarize-document` → batched `embed-and-upsert-batch-*` (`30`/batch, cancellation guard) → `finalize-document` (supersedes prior `doc_family_id` versions only after new version succeeds).
- **Post-RAG bilingual anchor ([`prompts.ts`](./src/worker/agent/prompts.ts)):** `buildPostRagLanguageAnchor` appends an explicit reply-language instruction immediately after retrieved chunks and tool outputs so Turkish notes never hijack English answers (and vice versa).

### 5. Schema-Enforced Read-Only GenUI & Multimodal R2 Hygiene

- **Native constrained decoding GenUI ([`genui-catalog.ts`](./src/shared/genui-catalog.ts), [`ui-tools.ts`](./src/worker/agent/tools/ui-tools.ts)):** Exposes a flat, non-recursive Zod v4 `RenderUiInputSchema` (`metrics`, `barCharts`, `donutCharts`, `tables`, `callouts`, `tasks` — zero `$ref` recursion) so Gemini and Gemma 4 generate valid specs via native function-calling constraints. `compileRenderUiSpec` validates and compiles payloads into `@json-render/react@0.24.0` (`<Renderer />` wrapped in `normalizeExecutiveSpec` + `SpecErrorBoundary`). Mutating and HITL actions remain strictly in server-controlled Level-1 cards.
- **Session-isolated R2 attachments & token hygiene ([`chat-attachments.ts`](./src/worker/routes/chat-attachments.ts), [`history-hygiene.ts`](./src/worker/agent/history-hygiene.ts)):** Raw uploads land in R2 under `chat-attachments/{sessionId}/{fileId}` (never base64 in D1/DO SQLite) with server-derived canonical MIME allowlists and `X-Content-Type-Options: nosniff`. Only the **most recent user turn** is ephemerally hydrated (`4 MiB` binary / `24k` char text cap), while inline base64 payloads from prior turns are automatically stripped.

---

## At a Glance: Operational, AI & Security Contract

| Property | Behavior | Implementation |
| :--- | :--- | :--- |
| **HITL Enforcement** | Server-side `toolApproval` state machine (`Tier 0–3`), dry-run blast radius for Tier 3, fail-closed default for unknown tools. | [`hitl-policy.ts`](./src/worker/agent/hitl-policy.ts) |
| **Retrieval Consistency** | Separate `kb-docs` / `kb-memories` indexes, no semantic hard-filters (`workspace_id` tenant scoping only), `topK + 5` over-fetch, D1 `status = 'active'` hydration. | [`retrieval.ts`](./src/worker/kb/retrieval.ts), [`embeddings.ts`](./src/worker/kb/embeddings.ts) |
| **Prompt Injection Defense** | Dynamic KB manifest wrapped in `<knowledge_hub_inventory untrusted="true">` with control-char & `<` / `>` neutralization. | [`manifest.ts`](./src/worker/kb/manifest.ts), [`prompts.ts`](./src/worker/agent/prompts.ts) |
| **Memory Conflict Safety** | 4-step pipeline; invalid targets or reconciler failures always fall back to `CONFLICT` HITL (never silent overwrite). | [`conflicts.ts`](./src/worker/kb/conflicts.ts) |
| **Attachment & Token Hygiene** | Canonical MIME derivation, `nosniff`, strict `sessionId` prefix ownership, `4 MiB` per-turn hydration, prior-turn base64 stripping. | [`chat-attachments.ts`](./src/worker/routes/chat-attachments.ts), [`history-hygiene.ts`](./src/worker/agent/history-hygiene.ts) |
| **Privacy & ZDR Routing** | `createAI` + AI Gateway routes `gemini-3.5-flash-lite` → `@cf/google/gemma-4-26b-a4b-it`; `ZDR` forces Workers AI and suppresses Langfuse export. | [`router.ts`](./src/worker/llm/router.ts), [`langfuse.ts`](./src/worker/observability/langfuse.ts) |
| **Grounded Math** | `Overdue` and `Team Workload %` computed exclusively by pure shared TypeScript helpers across API tools and UI. | [`workload.ts`](./src/shared/workload.ts) |
| **GenUI Safety** | Flat non-recursive Zod v4 `render_ui` schema + `validateSpec` + `SpecErrorBoundary`; strictly read-only. | [`genui-catalog.ts`](./src/shared/genui-catalog.ts), [`ui-tools.ts`](./src/worker/agent/tools/ui-tools.ts) |

---

## Companion Surfaces: Workspace Hub, Knowledge Hub & Marketplace

<table>
  <tr>
    <td align="center" valign="top" width="50%">
      <img src="./docs/assets/workspace-hub-workload.png" alt="Obsidian Command Dark Workspace Hub Team & Workload view showing 4 members with Deniz Kaya critically overloaded at 115% (2 overdue P0s) matching the hero dashboard" width="100%" />
      <br /><sub><b>Workspace Hub (Obsidian Command Dark)</b> — Deterministic workload math (`Deniz 115%` critically overloaded with `2` overdue P0s, `Selin 78%`, `Elif 63%`, `Mert 55%`), matching the hero dashboard verbatim.</sub>
    </td>
    <td align="center" valign="top" width="50%">
      <img src="./docs/assets/knowledge-hub-rag.png" alt="Nordic Slate Light Knowledge Hub showing hybrid semantic + FTS5 search, Documents and Memories tabs, and explicit file format limits" width="100%" />
      <br /><sub><b>Knowledge Hub (Nordic Slate Light)</b> — Dual-store inspector separating versioned `Documents` from atomic `Memories`, hybrid search bar, and upload dropzone (paired with Workflow SSE progress streaming).</sub>
    </td>
  </tr>
</table>

---

## Key Engineering Decisions, Trade-offs & What We Ruled Out

| Decision | Alternative Considered | Rationale & Trade-off |
| :--- | :--- | :--- |
| **Single Worker + `AIChatAgent` DO + Cloudflare Workflows** | `Mastra`, `LangGraph.js`, `LlamaIndex.TS`, `Google ADK` | Zero TCP checkpointer hangs, no `new Function()` AJV friction, minimal cold start, and native DO SQLite + Workflows durability. Trade-off: tight coupling to Cloudflare primitives. |
| **Flat Zod v4 `render_ui` tool + `@json-render/react`** | `Google A2UI` or inline ```` ```spec ```` JSONL blocks | A2UI pins `zod@^3.25.76` (colliding with Zod v4) and adds heavy `web_core` weight; flat tool parameters leverage native constrained decoding on Gemini and Gemma 4 without recursive `$ref` drift. |
| **Separate `kb-docs` / `kb-memories` + D1 `status = 'active'` hydration** | Vectorize metadata-only soft-delete filters | Prevents semantic hard-filters from hurting recall and guarantees `0 ms` zero-zombie consistency across Vectorize's async WAL window; reserves `namespace` for future multi-tenancy. |
| **Prompt-tail KB manifest + 4-step memory reconciliation** | Always-on chunk pre-RAG or silent LLM overwrite (`Mem0 v1/v2`) | Avoids wasting retrieval latency/context on unrelated turns and keeps prefix prompt caches warm while preventing contradictory overwrites via explicit `CONFLICT` HITL. |
| **In-isolate typed `ExecutivePlugin` + unified Workspace Hub** | Day-1 internal MCP mesh or split Task/User plugins | Eliminates JSON-RPC/HTTP overhead for first-party tools in one Worker isolate and avoids cross-plugin split-brain writes. External MCP bridge can wrap this contract later. |
| **`BasicTracerProvider` + `fetch()` OTLP/JSON + pure-TS Langfuse v6 evals** | `@opentelemetry/sdk-node`, Python `DeepEval`, `Evalite`, `Promptfoo redteam` | `NodeSDK` targets Node 22+ and breaks V8 isolates; `Evalite` was archived in Nov 2026; `Promptfoo redteam` incurs high CI token cost. Custom `fetch()` OTLP + `langfuse-lite` stays pure TS and `$0` in CI. |
| **Route-scoped `run_worker_first` + cookie-first `Paraglide JS v3.5.1`** | Global `run_worker_first: true` or `/tr/` URL prefixes / `AsyncLocalStorage` | Keeps JS/CSS/font assets free of Worker invocation quotas (`["/api/*", "/agents/*"]` only), enables zero-reload `EN`/`TR` switching without dropping live WebSockets, and passes `{ locale }` explicitly across DO/Workflow hops. |

---

## Evaluations, Observability & Quality Baselines

| Gate / Suite | Command | Verified Baseline | Regression Floor / Notes |
| :--- | :--- | :--- | :--- |
| **Golden & Paired Security Evals** | `npm run eval:experiment` | **`30/30` PASS** (`agentic-executive-golden-v1`) | `deterministic`: `1.00` (floor `>= 0.95`, `16` cases) · `zero_zombie`: `1.00` (floor `1.00`, `2` cases) · `paired_security`: `1.00` (floor `>= 0.90`, `12` cases). Optional thin Gemini Faithfulness judge (`target >= 0.80`) + Langfuse v6 `client.experiment.run()` with `RegressionError` gating. |
| **Unit + Worker/DO Integration** | `npm run verify:fast` | **`24/24` files · `116/116` tests PASS** | `76` unit (`18` files) + `40` Cloudflare Worker/DO tests (`6` files, incl. `isolation-and-limits.worker.test.ts` `15/15`; `Vitest ^5.1.2` + `@cloudflare/vitest-plugin`), Biome `2.6.11` (`143` files, `0` errors/warnings), 3 strict `tsc` projects (`client`, `worker`, `test`). |
| **Live Browser E2E & WCAG AA** | `npm run test:e2e` | **`6/6` PASS** *(live `workers.dev`, Plan 007 baseline)* | Covers Light/Dark `axe-core` WCAG 2.1 AA (`0` critical/serious violations), zero-reload `TR ↔ EN` state preservation, Marketplace Standalone Mode toggle, Workspace CRUD, KB tabs/search, and Chat controls (`0` console/page/HTTP `>=400` errors). |

- **Workers-native Langfuse v6 OTel ([`langfuse.ts`](./src/worker/observability/langfuse.ts)):** Uses `BasicTracerProvider` + `LangfuseSpanProcessor({ exportMode: "immediate", mediaUploadEnabled: false })` + an uncompressed `fetch()` OTLP/JSON exporter (`x-langfuse-ingestion-version: 4`), cached per isolate and flushed via `ctx.waitUntil(forceFlush())`. Wraps the turn tracer directly (`wrapTracerWithAttributes`) so `sessionId`, `tags`, and `metadata` stamp onto every span without `NoopContextManager` loss. Zero-overhead no-op when keys are absent or `privacyMode === "zdr"`.

```sh
npm run eval:experiment   # Offline $0 deterministic + zero-zombie + paired security suite
```

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React `19`, Vite `8`, TypeScript `5.9` (strict), Tailwind CSS `v4`, `@json-render/react@0.24.0`, `streamdown@^2.8.3`, `@phosphor-icons/react`, `geist@1.10.0` (`latin` + `latin-ext`), `@inlang/paraglide-js@^3.5.1` |
| **Agent Runtime & AI** | Vercel AI SDK `v7` (`ai@^7.1.15`, `@ai-sdk/google@^4`, `@ai-sdk/react@^4`), Cloudflare Agents SDK (`agents@0.37.1`, `@cloudflare/ai-chat@0.13.0`), Zod `v4` (`zod@^4.6.7`), `gemini-3.5-flash-lite`, `@cf/google/gemma-4-26b-a4b-it`, `@cf/google/embeddinggemma-2` (`768d`) |
| **Edge Platform & Data** | Cloudflare Workers (`compatibility_date: 2026-12-18`, `nodejs_compat`), Static Assets, Hono `4`, Durable Objects (SQLite), Cloudflare Workflows (`env.AI.toMarkdown()`), AI Gateway, D1 + FTS5 (`4` migrations, `workspace_id` isolation), R2 (`96h` lifecycle), Vectorize `v2` (`kb-docs`, `kb-memories` + `workspace_id` metadata indexes) |
| **Observability & QA** | Langfuse JS `v6` (`6.2.0` `@langfuse/{otel,tracing,vercel-ai-sdk,client}`), `langfuse-lite` (local zero-Docker), `@opentelemetry/sdk-trace-base`, Biome `2.6.11`, Vitest `^5.1.2` + `@cloudflare/vitest-plugin@^1.13.0`, Playwright `^1.66.1` + `@axe-core/playwright` |

---

## Verification, CI/CD Gates & Agent Harness

| Tier | Trigger | Scope |
| :--- | :--- | :--- |
| **Tier 1: Local / Pre-Commit** | Every commit (`.githooks/pre-commit`, `.githooks/commit-msg`) | `npm run verify:fast` (`paraglide-js compile`, 3-project `tsc --noEmit`, Biome lint/format + `noRestrictedImports`, `24` Vitest suites) and Conventional Commits check. |
| **Tier 2: PR & Push CI** | PRs & pushes ([`ci.yml`](./.github/workflows/ci.yml)); path-filtered PRs & `workflow_dispatch` ([`evals.yml`](./.github/workflows/evals.yml)) | Full `verify:fast` + production `vite build`; `Golden Evals` runs `npm run eval:experiment` on `agent/**`, `kb/**`, `plugins/**`, `shared/{workload,constants}.ts`, and `evals/**` changes. |
| **Tier 3: Automated CD** | Push to `main` / manual dispatch ([`ci.yml`](./.github/workflows/ci.yml)) | Concurrency-serialized expand-contract remote D1 migrations (`npx wrangler d1 migrations apply DB --remote`) → `npm run build` → `cloudflare/wrangler-action@v4` deploy. |

### AI Agent Context & Harness Architecture

To keep engineering invariants enforced in code rather than prompt memory, this repository pairs a progressive-disclosure context budget with mechanical guardrails:

| Layer | Artifact | Enforcement |
| :--- | :--- | :--- |
| **Root Entrypoint** | [`AGENTS.md`](./AGENTS.md) (`65` lines) | Canonical commands, module boundaries, planning protocol, and on-demand reading triggers. |
| **Living State** | [`docs/NOW.md`](./docs/NOW.md) (`<60` lines) | Standalone milestone snapshot and verified baselines for zero-history session handoffs. |
| **On-Demand Skills** | `.agents/skills/` (`5` skills) | `plan-feature`, `orchestrate-work`, `git-workflow`, `handoff`, and `testing-qa` loaded only when active. |
| **Static Boundaries & Review** | [`biome.json`](./biome.json), `.githooks/`, `docs/plans/` | Biome `noRestrictedImports` blocks illegal cross-layer imports (`src/shared`, `src/client`, `src/worker`+`src/plugins`, banning `NodeSDK` and legacy `vitest-pool-workers`); zero-history plans archived verbatim in `docs/plans/archive/` after independent read-only Blind Reviewer `PASS`. |

<details>
<summary>Repository Structure</summary>

```text
agentic-executive/
├── src/
│   ├── client/               # React 19 SPA, OKLCH themes, Paraglide TR/EN, Chat, GenUI registry, HITL cards, Companion Hubs
│   ├── worker/
│   │   ├── agent/            # ExecutiveChatAgent DO, HITL policy, prompts, R2/base64 hygiene, 14 tool definitions
│   │   ├── kb/               # Chunker, embeddinggemma-2 prefixes, dual-index RRF, 4-step conflicts, manifest, summarizer
│   │   ├── llm/              # createAI + AI Gateway primary/ZDR router
│   │   ├── observability/    # Workers-native Langfuse JS v6 BasicTracerProvider + fetch() OTLP/JSON exporter
│   │   ├── routes/           # Hono API routes (workspace, kb + Workflow SSE, plugins, chat-attachments)
│   │   ├── workflows/        # KnowledgeIngestWorkflow (toMarkdown -> chunk -> summarize -> embed -> finalize)
│   │   └── workspace/        # D1 Workspace service, atomic counters & blast-radius dry-run previews
│   ├── plugins/              # Typed ExecutivePlugin contract & D1-backed registry (workspace-hub, knowledge-hub, web-research)
│   └── shared/               # Pure TS types, Zod v4 schemas, json-render catalog, workload/overdue math, Intl helpers
├── migrations/               # Expand-contract D1 SQL migrations (0001..0004 incl. workspace_id isolation & FTS5 v2)
├── evals/                    # Pure-TS Langfuse golden dataset (30 cases) & run.ts experiment runner
├── tests/                    # unit/ + colocated src/**/*.test.ts (18 unit files total), worker/ (6 files), e2e/ (1 spec)
├── messages/                 # Paraglide JS v3 TR/EN catalogs (385 keys each)
├── docs/                     # ARCHITECTURE, INVARIANTS, DESIGN, NOW, assets/, and archived zero-history plans
├── .agents/skills/           # 5 progressive-disclosure agent skills
├── .github/workflows/        # ci.yml (verify + auto-CD) and evals.yml (path-filtered golden evals)
└── .githooks/                # pre-commit (verify:fast) and commit-msg (Conventional Commits)
```

</details>

---

## Known Limitations & Non-Goals

- **Unpaid Gemini Free Tier privacy boundary:** Permitted only for demo/non-confidential data outside EEA/UK/CH. Enable the in-app **`ZDR` toggle** (routes strictly to Workers AI `@cf/google/gemma-4-26b-a4b-it` and suppresses external Langfuse export) or upgrade to paid Tier 1 for confidential/EEA workloads. Note that async ingestion summarization and memory reconciliation do not yet forward per-request `privacyMode` end-to-end (tracked as a follow-up hardening item in Plan `008`).
- **`.pptx` / `.ppt` conversion gap:** Cloudflare `env.AI.toMarkdown()` does not support PowerPoint files; Knowledge Hub uploads reject them cleanly with clear guidance, while chat attachments keep them stored in R2 without inline extraction.
- **Anonymous workspace isolation vs. full user auth:** Every browser visitor gets an isolated `96h` demo workspace (signed `__Host-ae_ws` cookie, D1 `workspace_id` scoping, Vectorize `workspace_id` metadata indexes, R2 prefix scoping, and multi-layer rate limits / daily quotas with automated TTL/LRU reaper). Full user authentication, RBAC, and a dedicated `staging` environment are deferred post-v1.
- **Optional external search & post-v1 evals:** Web Research degrades gracefully to `"API key required"` when `WEB_SEARCH_API_KEY` is unset; Langfuse managed online evaluators and `Promptfoo redteam` are deferred post-v1.

---

## Running Locally

**Prerequisites:** Node.js `22+` and `npm`.

```sh
git clone https://github.com/cewjh/agentic-executive.git
cd agentic-executive
npm install                     # Configures local .githooks/ automatically
cp .dev.vars.example .dev.vars  # Optional: GEMINI_API_KEY, WEB_SEARCH_API_KEY, LANGFUSE_*
npm run db:migrate:local
npm run db:seed:local
npm run dev
```

Optional zero-Docker local Langfuse tracing:

```sh
npm run langfuse:local          # Starts langfuse-lite SQLite emulator on http://localhost:3000
```

### Verification Commands

```sh
npm run verify:fast             # Paraglide compile, 3x tsc --noEmit, Biome lint/format, 24 Vitest suites (116 tests)
npm run eval:experiment         # 30-case golden & paired security eval suite
npm run test:e2e                # Playwright + axe-core WCAG AA E2E suite (set E2E_BASE_URL for live target)
npm run build                   # Production client + Worker bundle
```

---

## Further Documentation

- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) — System overview, model economics, storage split, and ruled-out options.
- [`docs/INVARIANTS.md`](./docs/INVARIANTS.md) — 16 non-negotiable engineering invariants enforced by tests, hooks, and Blind Reviewer audits.
- [`docs/DESIGN.md`](./docs/DESIGN.md) — Nordic Slate Light / Obsidian Command Dark OKLCH design system, Turkish-safe typography, and Paraglide i18n spec.
- [`docs/NOW.md`](./docs/NOW.md) — Current milestone snapshot, verified baselines, and active auto-CD state.
- [`AGENTS.md`](./AGENTS.md) — Root agent harness entrypoint, module boundaries, and orchestration protocol.
