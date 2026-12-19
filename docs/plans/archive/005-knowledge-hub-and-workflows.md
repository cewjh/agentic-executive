# Plan 005: Knowledge Hub, R2 Storage, Workflows Ingestion & Conflict Detection

## 1. Objective & Explicit Non-Goals
- **Goal:** Implement the complete **Knowledge Hub** (`kb_documents` + `kb_memories`), R2 raw binary upload/download, durable **`KnowledgeIngestWorkflow`** (`env.AI.toMarkdown()` -> 300-600 token chunker -> `@cf/google/embeddinggemma-2` native 768d -> `KB_DOCS_INDEX.upsert()` -> D1 `status = 'active'` + FTS5), honest live SSE progress via **`WorkflowInstance.subscribe()`**, Zero-Zombie Hybrid Retrieval (`Promise.all` over `kb-docs` + `kb-memories` + D1 FTS5 RRF + D1 `status = 'active'` hydration), 4-step Mem0-v3-informed **Memory Conflict Detection** (`NOOP | ADD | SUPERSEDE | CONFLICT`), and the **KB Inspector UI** (Documents & Memories tabs, drag-drop upload with live SSE progress card, conflict resolution card, soft-delete + `[Undo]`, Split Side-Pane source viewer).
- **Non-Goals (Do Not Build):**
  - No `AIChatAgent` tool loop or chat streaming UI (Plan `006` consumes `hybridSearchKnowledge`, `saveMemory`, `deleteDocument`, `deleteMemory`, and `createDocumentUpload` built here).
  - No Langfuse OTel instrumentation or eval datasets (Plan `007`).
  - No `.pptx` conversion via `toMarkdown()` (unsupported by Workers AI; reject cleanly in KB upload with explicit message — native `.pptx` ad-hoc chat analysis routes to Gemini in Plan `006`).

## 2. Environment & Locked Decisions
- **Pre-Flight Sync:** Read archived `003` and `004` plans and verify actual binding names (`AI`, `DB`, `KB_BUCKET`, `KB_DOCS_INDEX`, `KB_MEMORIES_INDEX`, `KB_INGEST_WORKFLOW`) and UI component primitives before dispatching WPs.
- **Locked Embedding Contract (Invariant #1):**
  - Model: **`@cf/google/embeddinggemma-2`** (Workers AI, native **`768d`**, 8,192 ctx, 100+ langs EN+TR, multimodal, ZDR, 154 Neurons/M). **Never dynamically fall back to another embedding model.**
  - Workers AI API schema: `{ input: string[] }` -> `{ data: Array<{ index: number; embedding: number[] }> }` (NOT `{ shape, data: number[][] }`).
  - Mandatory text prefixes:
    - `kb-docs` query: `task: search result | query: ${query}`
    - `kb-docs` document chunk: `title: ${title || "none"} | text: ${chunk}`
    - `kb-memories` dedup/query/store: `task: sentence similarity | query: ${fact}`
    - Media embeddings: **NO prefix**; base64 data URI only.
- **Dual Vectorize Indexes & Zero-Zombie Lifecycle (Invariant #2):**
  - `KB_DOCS_INDEX` (`kb-docs`) and `KB_MEMORIES_INDEX` (`kb-memories`), queried in parallel via `Promise.all` with independent `topK` (`8` docs, `5` memories).
  - **ZERO semantic/category metadata hard-filters** on Vectorize queries.
  - Delete/supersede updates D1 authority row first (`status = 'deleted' | 'superseded'`, preserving text for `[Undo]`) and calls `deleteByIds(ids)` (batched at `<= 1,000` IDs).
  - Read path over-fetches (`topK: k + 5`) and hydrates text from D1 with `WHERE id IN (...) AND status = 'active'` (0ms strong consistency across Vectorize's <30s-2m async WAL window).
- **Hybrid Retrieval:** Combine dense Vectorize matches + D1 FTS5 BM25 matches via Reciprocal Rank Fusion (`score = sum(1 / (60 + rank))`) to eliminate `embeddinggemma-2`'s English finance soft spot (`FiQA2018`).
- **4-Step Conflict Detection (Mem0 v3-informed):**
  1. D1 normalized SHA-256 hash match -> `NOOP` (~2ms, $0).
  2. Parallel `kb-memories` cosine `>= 0.60` + D1 FTS5 top-5 lexical candidates -> hydrate active candidates.
  3. Zero candidates (~70-85% of writes) -> fast-path `ADD` immediately ($0 LLM).
  4. Selective LLM reconciliation (capable model via shared `src/worker/llm/router.ts`, never nano!) -> `NOOP | ADD | SUPERSEDE | CONFLICT`. Ambiguous contradictions save as `status = 'pending_conflict'` (never silently overwrite!) and surface an inline HITL card.

## 3. Ruled Out (Do Not Re-Propose)
- **Single Vectorize index with `metadata.kind`:** Mixes symmetric/asymmetric spaces and causes doc chunks to drown out memories.
- **Metadata-only soft-deletes in Vectorize:** Leaks zombie facts on missed filters and wastes 5M stored-dim Free quota.
- **Silent write-time LLM overwrite (Mem0 v1/v2):** Degrades long-memory accuracy by 20-26 pts.
- **Cloudflare AI Search (ex-AutoRAG) for primary RAG:** 1,000/month semantic query Free ceiling too low.
- **JS PDF parsers (`pdf.js`/`pdf-parse`) inside Workers Free:** Exceeds 10ms CPU limit; always use off-Worker `env.AI.toMarkdown()`.
- **Base64 file storage in D1 / DO SQLite:** Always store raw binaries in `KB_BUCKET` (R2).
- **Polling timers for ingestion progress:** Use `WorkflowInstance.subscribe()` SSE.
- **`.pptx` passed to `env.AI.toMarkdown()`:** Unsupported format; validate explicitly and surface localized error.

## 4. Strict File Scope
- **Create:**
  - `src/worker/llm/router.ts` (shared `createAI` + AI Gateway router: `gemini-3.5-flash-lite` primary -> `@cf/google/gemma-4-26b-a4b-it` fallback, `vendorKey` & privacy-mode guard — reused directly by Plan `006`)
  - `src/worker/kb/embeddings.ts` (locked `embeddinggemma-2` client + prefix helpers + batching)
  - `src/worker/kb/chunker.ts` (fast paragraph/sliding-window 300-600 token chunker, zero backtracking regex / no `tiktoken`)
  - `src/worker/kb/retrieval.ts` (`hybridSearchKnowledge`, RRF merger, D1 `status = 'active'` hydration)
  - `src/worker/kb/conflicts.ts` (4-step memory conflict pipeline + injectable LLM reconciler for tests)
  - `src/worker/kb/service.ts` (`createDocumentUpload`, `deleteDocument`, `undoDocument`, `saveMemory`, `resolveConflict`, `deleteMemory`, `undoMemory`, `deleteByIdsBatched`)
  - `src/worker/workflows/kb-ingest-workflow.ts` (replace stub with full durable workflow)
  - `src/worker/routes/kb.ts`
  - `src/worker/llm/router.test.ts`, `src/worker/kb/chunker.test.ts`, `src/worker/kb/retrieval.test.ts`, `src/worker/kb/conflicts.test.ts` (unit tests)
  - `tests/worker/kb-lifecycle.worker.test.ts` (D1 + R2 + FTS5 + mocked AI/Vectorize lifecycle tests)
  - `src/client/features/knowledge/KnowledgeHubView.tsx`, `DocumentsTab.tsx`, `MemoriesTab.tsx`, `UploadDropzone.tsx`, `IngestProgressCard.tsx`, `ConflictCard.tsx`, `KnowledgeSourcePane.tsx`
- **Modify:**
  - `src/worker/index.ts` (mount `/api/kb`)
  - `src/client/App.tsx`, `src/client/components/shell/SplitSidePane.tsx` (wire Knowledge Hub & source viewer)
  - `messages/en.json`, `messages/tr.json` (all KB, ingestion step, conflict, and error keys)
  - `docs/NOW.md` (post-completion update)
- **Reference Only (Do Not Edit):**
  - `docs/ARCHITECTURE.md`, `docs/DESIGN.md`, `docs/INVARIANTS.md`, `migrations/0001_initial_schema.sql`

## 5. Exact Contracts, Schemas & Symbols

### 5.1 Supported Upload Formats (Validated Server + Client)
- Plain text/UTF-8 (skip `toMarkdown()`): `.md`, `.txt`.
- Off-Worker `env.AI.toMarkdown()`: `.pdf`, `.docx`, `.xlsx`, `.xls`, `.csv`, `.html`, `.xml`, `.ods`, `.odt`, `.png`, `.jpg`, `.jpeg`, `.webp`.
- Reject `.pptx` and unsupported MIME types cleanly with localized `KB_UNSUPPORTED_FORMAT`. Cap upload size at `10 MiB` (plain text/PDF) / `4 MiB` (rich docs/images).

### 5.2 `KnowledgeIngestWorkflow` Steps (Each Step Resets Free 10ms CPU!)
1. `step.do("extract-markdown")`: Read bytes from `KB_BUCKET.get(r2Key)`; decode UTF-8 for `.md`/`.txt` or call `env.AI.toMarkdown([{ name, blob }])` for rich formats.
2. `step.do("chunk-content")`: Run `chunkMarkdown(text, { minTokens: 300, targetTokens: 450, maxTokens: 600, overlapTokens: 60 })` -> deterministic IDs `${docId}:${i}`.
3. `step.do("embed-and-upsert-batch-${b}")` (batches of 25-40 chunks): Call `embedDocuments(env.AI, title, chunks)` -> `env.KB_DOCS_INDEX.upsert(vectors)` -> insert rows into `kb_document_chunks` + `kb_document_chunks_fts`.
4. `step.do("finalize-document")`: Update `kb_documents.status = 'active'`, `chunk_count = totalChunks`. On terminal error, update `status = 'failed'`, `error_code`.
- **Duplicate/Supersession Detection:** Compute SHA-256 `content_hash` on upload; exact duplicate warns/no-ops; same `doc_family_id` marks older `kb_documents.status = 'superseded'`, marks older `kb_document_chunks.status = 'superseded'`, deletes old rows from `kb_document_chunks_fts` in the same `DB.batch(...)`, and calls `deleteByIdsBatched()`.
- **Explicit FTS5 Sync Contract (NO SQLite triggers):** Every write to `kb_document_chunks` or `kb_memories` (insert, edit, supersede, delete, undo, conflict resolution) updates `kb_document_chunks_fts` / `kb_memories_fts` explicitly inside the same `DB.batch(...)` call so FTS5 never drifts or duplicates rows.

### 5.3 SSE Endpoint (`WorkflowInstance.subscribe()`)
```ts
GET /api/kb/ingest/:workflowId/events
```
- Reads `Last-Event-ID` header as numeric `cursor`.
- Calls `using subscription = await instance.subscribe({ cursor, filter: ["step_started", "step_completed", "step_errored", "workflow_completed", "workflow_errored", "workflow_terminated"] })`.
- Attaches `stream.onAbort(() => subscription[Symbol.dispose]())`.
- Loops `const next = await subscription.next(); if (next.done) break;` and writes SSE frames with **language-neutral step codes** (`extract`, `chunk`, `embed`, `finalize`) localized on the client via Paraglide!

### 5.4 Knowledge API Routes
- `GET /api/kb/documents` (filter: `status`, `q`)
- `POST /api/kb/documents` (`multipart/form-data` -> R2 put -> D1 insert `'indexing'` -> `KB_INGEST_WORKFLOW.create(...)` -> returns `{ document, workflowId }`)
- `GET /api/kb/documents/:id` (metadata + chunk previews + R2 download link)
- `GET /api/kb/documents/:id/file` (streams raw file from `KB_BUCKET`)
- `DELETE /api/kb/documents/:id` (D1 `status = 'deleted'` + mark chunks `'deleted'` + delete from `kb_document_chunks_fts` in `DB.batch(...)` + `deleteByIdsBatched()` + `audit_actions` returning `auditId`)
- `GET /api/kb/memories` (filter: `status`, `kind`, `q`)
- `POST /api/kb/memories` (runs 4-step conflict pipeline using `src/worker/llm/router.ts` + explicit `kb_memories_fts` sync -> returns `{ outcome: 'NOOP' | 'ADD' | 'SUPERSEDE' | 'CONFLICT', memory, conflictCandidates? }`)
- `PATCH /api/kb/memories/:id` (edit text -> re-hash, update `kb_memories_fts` in `DB.batch(...)`, re-embed, upsert)
- `POST /api/kb/memories/:id/resolve-conflict` (body: `{ resolution: 'replace_old' | 'keep_both' | 'cancel' }` -> explicit `kb_memories_fts` + `deleteByIdsBatched()` sync)
- `DELETE /api/kb/memories/:id` (D1 `status = 'deleted'` + delete from `kb_memories_fts` + `deleteByIdsBatched()` + `audit_actions` returning `auditId`)
- `POST /api/kb/undo/:auditId` (unified undo matching Plan `004`: restores `kb_documents` or `kb_memories`, restores FTS5 rows in `DB.batch(...)`, and re-upserts vectors)
- `POST /api/kb/search` (body: `{ query, topKDocs?: 8, topKMemories?: 5 }` -> returns fused RRF results with D1 provenance & `status = 'active'` guarantee)

## 6. Atomic Commit Sequence
- [x] **Commit 1 (WP1):** `feat(kb): add embeddinggemma-2 client, chunker, hybrid RRF search, and conflict pipeline`
  - Files: `src/worker/llm/router.ts`, `src/worker/kb/embeddings.ts`, `chunker.ts`, `retrieval.ts`, `conflicts.ts` + unit tests (`*.test.ts`)
  - Proof: `npm run test:unit` verifies `vendorKey` & ZDR privacy guard, mandatory prefixes, no prefix on media, RRF ranking, zero-zombie D1 hydration even when Vectorize returns stale IDs, and all 4 conflict outcomes.
- [x] **Commit 2 (WP2):** `feat(kb): add R2 upload, KnowledgeIngestWorkflow, SSE events, and KB API routes`
  - Files: `src/worker/kb/service.ts`, `src/worker/workflows/kb-ingest-workflow.ts`, `src/worker/routes/kb.ts`, `src/worker/index.ts`, `tests/worker/kb-lifecycle.worker.test.ts`
  - Proof: `npm run test:worker` verifies `.pptx` rejection, R2 binary isolation, delete -> tombstone + `deleteByIds`, undo, and conflict resolution atomicity.
- [x] **Commit 3 (WP3):** `feat(ui): build Knowledge Hub inspector with live SSE progress and conflict cards`
  - Files: `src/client/features/knowledge/*`, `src/client/App.tsx`, `src/client/components/shell/SplitSidePane.tsx`, `messages/en.json`, `messages/tr.json`
  - Proof: `npm run verify:fast && npm run build` passes; full TR/EN catalog parity.
- [x] **Commit 4 (Final — Live Deploy + Archive):** Run `wrangler deploy`, smoke-test real R2 upload, `KnowledgeIngestWorkflow` SSE progress, hybrid search, soft-delete + `[Undo]`, and conflict resolution on the live `workers.dev` URL, archive `005-knowledge-hub-and-workflows.md`, and sync exports into Plans `006`–`007` and `docs/NOW.md`.
  - Proof: Live smoke check green (`0` console/`>=400` errors); Blind Reviewer `VERDICT: PASS`, `git status` clean, pushed to `origin/main`.

## 7. Pitfalls & Platform Guardrails
- `WorkflowInstance.subscribe()` MUST dispose cleanly via `using` and `stream.onAbort` to avoid dangling RPC handles.
- Pass explicit `{ locale }` (never ALS) inside Workflow steps; persist neutral `{ code, params }` error/status codes.
- Batch `deleteByIds()` in chunks of `<= 1,000` IDs; handle Vectorize WAL lag strictly via D1 `status = 'active'` hydration.
- Avoid complex regex backtracking or JS tokenizers (`tiktoken`) in `chunker.ts` to stay well inside 10ms Free CPU per Workflow step.

## 8. Orchestration & Verification Checkpoints
- **WP1 (Pure KB Core + Unit Tests):** Independent module + tests.
- **WP2 (Workflow + R2 + Routes + Worker Tests):** Depends on WP1 interfaces.
- **WP3 (KB Inspector UI):** Can run in parallel with WP2 using the `Kb*Schema` contracts established in `src/shared/schemas.ts` (Plan `003`).
- **Checkpoint Loop:** Blind Reviewer after each WP (`VERDICT: PASS` / `BLOCKED` -> Fix -> Re-Review until `PASS`) -> `npm run verify:fast && npm run build` -> Pre-flight sync into Plans `006`–`007` -> Archive `005`.

## 9. Completion Notes & Verified Baselines (2026-12-20)
- **Live URL:** `https://agentic-executive.cewjh-i.workers.dev` (Version ID `8f3dbd28-7c3d-4708-9cea-277d45959da6`, startup `108 ms`)
- **Observed Live Production Smoke Checks (Real R2 + Workflows + `embeddinggemma-2` + Vectorize + FTS5):**
  - `.pptx` upload -> HTTP `400`, `KB_UNSUPPORTED_FORMAT`
  - `.md` upload -> HTTP `201` (`doc-26f6ccb5-296`, `wf: kb-ingest-doc-26f6ccb5-296`) -> Workflow reached `active` (`chunks=1`) in ~4s
  - `POST /api/kb/search` before delete -> HTTP `200`, matched `doc-26f6ccb5-296` (`score: 0.016393`)
  - `DELETE /api/kb/documents/doc-26f6ccb5-296` -> HTTP `200` -> immediate `POST /api/kb/search` -> `docHits: 0` (0ms Zero-Zombie guarantee verified live)
  - `POST /api/kb/memories` -> HTTP `201` (`ADD`, `mem-9a0a2080-bea`) -> repeat -> HTTP `200` (`NOOP`) -> `DELETE` -> HTTP `200`
- **Verified Exports Ready for Plan `006`:**
  - `src/worker/llm/router.ts`: `createRoutedChatModel(env, { privacyMode })`, `resolveModelRouteConfig(env, opts)` (passes `vendorKey: "request"`, forces Workers AI Gemma 4 on `zdr`).
  - `src/worker/kb/service.ts`: `createKbServiceDeps(env)`, `createDocumentUpload`, `deleteDocument`, `saveMemory`, `resolveMemoryConflict`, `deleteMemory`, `undoKbAuditAction`, `deleteByIdsBatched`.
  - `src/worker/kb/retrieval.ts`: `hybridSearchKnowledge(deps, { query, topKDocs, topKMemories })`.
  - `src/worker/kb/conflicts.ts`: `createLlmMemoryReconciler` uses `streamText` + `maxOutputTokens: 2048` (Invariant #8) and never guesses `SUPERSEDE` targets (Invariant #3).
  - `src/shared/constants.ts`: `DEFAULT_AI_GATEWAY_ID = "agentic-executive-gw"`.
  - `messages/en.json` & `messages/tr.json`: `252/252` exact 1:1 key parity; zero raw hex outside `tokens.css`/`index.html`.
- **Quality Gates:**
  - Blind Reviewer (`689d168a-d84d-45d5-bc4b-8a58ce7215a6`) -> `VERDICT: PASS` (0 `BLOCKER`, 0 `MAJOR`; all 8 prior `MAJOR` findings resolved in `3f1486d`).
  - `biome check .`: `90` files, `0` errors, `0` warnings.
  - `vitest run`: `9/9` test files, `31/31` tests passed (`6.54s`).
  - `vite build`: Worker `4,025.92 kB` (`984.23 kB` gzip), Client `439.38 kB` (`119.10 kB` gzip).
- **Commits:** `d206f5a` (WP1), `4d86c6d` (WP2), `e41b506` (WP3), `3f1486d` (review fixes).
