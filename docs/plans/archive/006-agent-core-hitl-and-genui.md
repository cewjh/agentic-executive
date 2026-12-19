# Plan 006: Agent Core (`AIChatAgent`), Tools, HITL Engine & Executive Chat UI

## 1. Objective & Explicit Non-Goals
- **Goal:** Wire the live **`ExecutiveChatAgent`** (`@cloudflare/ai-chat` `AIChatAgent` DO w/ `chatRecovery = true`), reusing the shared **`src/worker/llm/router.ts`** (`createAI` + AI Gateway: `gemini-3.5-flash-lite` Primary -> `@cf/google/gemma-4-26b-a4b-it` Fallback), dynamic plugin tool assembly across all 3 plugins (`workspace-hub`, `knowledge-hub`, `web-research` w/ graceful BYOK degradation — **11 tools** total), bilingual system prompt + **post-RAG reply-language anchor**, multimodal R2 attachment handling + base64 history stripping, deterministic server-side **4-tier HITL engine**, and the full **Executive Chat UI** (semantic live status trace pills, Level-1 Static GenUI inline cards, Tier 1-3 HITL cards with immutable receipts, Skill starters, and 2-way Split Side-Pane sync).
- **Non-Goals (Do Not Build):**
  - No Google A2UI or Phase-2 `json-render` briefing surface (Level-1 Static GenUI only in v1).
  - No Langfuse OTel spans, golden eval scripts, or final release audit (Plan `007`), and no `Promptfoo redteam` (post-v1).
  - No external MCP client/server mesh for first-party tools.

## 2. Environment & Locked Decisions
- **Pre-Flight Sync:** Read archived `003`, `004`, and `005` plans to verify exact `src/plugins/`, `src/worker/llm/router.ts`, `src/worker/kb/`, `src/worker/workspace/service.ts`, and `src/client/components/ui/` exports before dispatching WPs.
- **Exact Imports (`agents@0.37.1` + `@cloudflare/ai-chat@0.13.0` + `ai@^7.1.15`):**
  - `import { createAI } from "agents/models/ai-sdk";`
  - `import { AIChatAgent } from "@cloudflare/ai-chat";` (NEVER `agents/ai-chat-agent` — throws deprecation error!)
  - `import { routeAgentRequest } from "agents";`
  - `import { useAgent } from "agents/react";`
  - `import { useAgentChat } from "@cloudflare/ai-chat/react";`
  - **CRITICAL `chatRecovery` Rule:** Set `chatRecovery = true;` (and optional `chatStreamStallTimeoutMs`) as a **class field**, NEVER inside `onStart()` (recovery evaluates before `onStart()`).
- **Exact `createAI` + `vendorKey` Rule:**
  - Option A (AI Gateway BYOK / Unified Billing — preferred in prod): `const google = createGoogleGenerativeAI({ apiKey: "cloudflare" });` with default `vendorKey: "gateway"`.
  - Option B (Worker secret `env.GEMINI_API_KEY` forwarded via AI Gateway): MUST pass `{ vendorKey: "request" }` — otherwise `createAI` silently strips `x-goog-api-key`!
  - Fallback array: `fallback: ["@cf/google/gemma-4-26b-a4b-it"]`.
- **Gemma 4 Serving Safety (Invariant #8, `cloudflare/ai#561`):** Always `stream: true`, `tool_choice: "auto"` (never `"required"` on long contexts), `max_completion_tokens >= 2048`, strict Zod validation + 1 retry.
- **FIRST PROTOTYPE VERIFICATION GATE (Mandatory!):** AI SDK v7 deprecated `needsApproval` on `tool()` in favor of `toolApproval` on `streamText`/`ToolLoopAgent`, while `@cloudflare/ai-chat@0.13.0` docs still show `needsApproval`. Write a focused `.worker.test.ts` verifying the exact approval pause -> resume -> single-execution path between `ai@^7.1.15` and `@cloudflare/ai-chat@0.13.0` **before** building the full HITL UI!
- **Bilingual LLM & Post-RAG Anti-Drift Rule (Invariant #14, `notelore #653`):**
  - Stable system prompt prefix carries user UI locale + reply policy (`auto` mirrors user's message language TR/EN and falls back to UI locale on short/ambiguous turns; optional override `always_tr | always_en`).
  - Append a short explicit **post-RAG reply-language anchor** immediately after retrieved KB chunks and tool outputs so Turkish notes never hijack English answers (and vice versa).
- **Multimodal Token Hygiene (Invariant #4):** Store uploaded chat attachments in R2 (`KB_BUCKET` under `chat-attachments/${sessionId}/${fileId}`), pass R2-key references in messages, stream bytes to Gemini/Gemma only when needed, and strip/summarize old raw base64 payloads from multi-turn history after the initial analysis turn (saves 50-65% multimodal tokens).

## 3. Ruled Out (Do Not Re-Propose)
- **Google A2UI / MCP Apps iframes / OpenAI ChatKit / Mastra / LangGraph.js / OpenAI Agents SDK / Google ADK / VoltAgent / LlamaIndex.TS:** Out of scope or incompatible with Workers.
- **Inline `<a2ui>` / declarative JSON UI mixed with tool calls on `gemini-3.5-flash-lite`:** Triggers `MALFORMED_FUNCTION_CALL`.
- **Prompt-only HITL (`"ask before deleting"`):** Always enforce Tiers 0-3 in deterministic server/tool policy code.
- **Base64 image blobs stored in DO SQLite or D1 rows:** Store in R2, reference by key.
- **Silent fallback to unpaid Gemini Free Tier on confidential/ZDR-marked sessions:** Respect explicit privacy mode toggle.
- **Auto-sending parameterized Skill templates on click:** Only instant-run read-only briefings (`mode: 'instant_briefing'`); templates populate the composer for review.

## 4. Strict File Scope
- **Create:**
  - `src/worker/agent/prompts.ts` (stable bilingual system prompt + post-RAG reply-language anchor + Skill prompts)
  - `src/worker/agent/hitl-policy.ts` (deterministic argument/blast-radius risk evaluator returning `'not-applicable' | 'approved' | 'user-approval'` + dry-run summary `{ code, params }`)
  - `src/worker/agent/history-hygiene.ts` (strips/summarizes prior-turn base64 image payloads)
  - `src/worker/agent/tools/workspace-tools.ts` (`workspace_search`, `workspace_get_member_workload`, `workspace_upsert_task`, `workspace_manage_member`, `workspace_bulk_reassign`, `workspace_delete_preview`)
  - `src/worker/agent/tools/kb-tools.ts` (`kb_search`, `kb_save_memory`, `kb_delete_item`, `kb_ingest_attachment`)
  - `src/worker/agent/tools/web-tools.ts` (`web_search` via `env.AI.websearch()` BYOK w/ graceful degradation)
  - `src/worker/routes/chat-attachments.ts` (R2 upload/fetch + size/MIME validation)
  - `src/worker/agent/hitl-policy.test.ts`, `src/worker/agent/prompts.test.ts`, `src/worker/agent/history-hygiene.test.ts`
  - `tests/worker/agent-hitl.worker.test.ts` (verifies `ai@^7` + `@cloudflare/ai-chat@0.13.0` approval handshake + `MockLanguageModelV4` trajectory)
  - `src/client/features/chat/ExecutiveChatView.tsx`, `MessageList.tsx`, `ActivityTracePill.tsx`, `Composer.tsx`, `AttachmentTray.tsx`, `SkillStarters.tsx` (reads static `STARTER_SKILLS` from `src/shared/skills.ts`, filtered by active plugins), `ThreadList.tsx`
  - `src/client/features/chat/cards/TaskCard.tsx`, `TeamWorkloadCard.tsx`, `KnowledgeIngestCard.tsx`, `UndoReceiptBar.tsx`, `PlanPreviewCard.tsx`, `DestructiveImpactCard.tsx`, `ConflictMemoryCard.tsx`, `WebSourcesCard.tsx`
- **Modify:**
  - `src/worker/agent/executive-chat-agent.ts` (replace stub with full `AIChatAgent`, reusing `src/worker/llm/router.ts`)
  - `src/plugins/workspace-hub/index.ts`, `src/plugins/knowledge-hub/index.ts`, `src/plugins/web-research/index.ts` (wire `createTools`)
  - `src/worker/index.ts` (mount `routeAgentRequest` on `/agents/*` and `/api/chat/attachments`)
  - `src/client/App.tsx`, `src/client/components/shell/LeftRail.tsx`, `src/client/components/shell/SplitSidePane.tsx`
  - `messages/en.json`, `messages/tr.json` (all chat, trace label, HITL, receipt, skill, and web-search keys)
  - `docs/NOW.md` (post-completion update)
- **Reference Only (Do Not Edit):**
  - `docs/ARCHITECTURE.md`, `docs/DESIGN.md`, `docs/INVARIANTS.md`

## 5. Exact Contracts, Schemas & Symbols

### 5.1 Intent-Shaped Tool Catalog (11 Tools Across 3 Plugins)
- **`workspace-hub` (6 tools — calling `src/worker/workspace/service.ts`):**
  - `workspace_search` (Tier 0): Search tasks & members in one call with human-readable keys (`ENG-42`).
  - `workspace_get_member_workload` (Tier 0): Calls shared `src/shared/workload.ts` (never LLM-estimated!).
  - `workspace_upsert_task` (Tier 1 single reversible write w/ `[Undo]` receipt; Tier 2 if batch).
  - `workspace_manage_member` (Tier 1 create/update; Tier 3 if removal w/ active/overdue P0 tasks).
  - `workspace_bulk_reassign` (Tier 2 inline editable Plan Preview Card w/ checkboxes + diffs).
  - `workspace_delete_preview` (Tier 0 server dry-run blast-radius helper feeding Tier-3 card).
- **`knowledge-hub` (4 tools):**
  - `kb_search` (Tier 0): Calls `hybridSearchKnowledge` (`kb-docs` + `kb-memories` + FTS5 RRF + D1 active hydration).
  - `kb_save_memory` (Tier 1 fast-path `ADD` / `NOOP` w/ `[Undo]`; Tier 2 `CONFLICT` card when contradiction detected).
  - `kb_delete_item` (Tier 1 single soft-delete memory w/ `[Undo]`; Tier 3 if deleting a document with chunks/citations).
  - `kb_ingest_attachment` (Tier 1): Triggers `KB_INGEST_WORKFLOW` for an R2 chat attachment, returns `{ workflowId, documentId }` immediately so `<KnowledgeIngestCard />` subscribes via `WorkflowInstance.subscribe()`.
- **`web-research` (1 tool):**
  - `web_search` (Tier 0): Calls `env.AI.websearch()` via AI Gateway BYOK; returns clean structured `{ unavailable: true, reasonCode: 'missing_api_key' }` when key absent (never throws/crashes chat).

### 5.2 Real-Time Status Streaming Contract
- `ToolUIPart` 7-state lifecycle (`input-streaming`, `input-available`, `approval-requested`, `approval-responded`, `output-available`, `output-error`, `output-denied`) mapped to localized semantic verbs (`Scanning team workload…`, `Updating tasks…`, etc.).
- `ReasoningUIPart` (`sendReasoning: true`) collapses on completion into one quiet pill (`✓ Worked for 2.4s · 3 steps`).
- `createUIMessageStream` + `writer.write({ type: 'data-status', data: { code, params }, transient: true })` streams intermediate pre-tool status without bloating DO SQLite history.
- Every settled HITL card (Undo / Plan Applied / Declined / Destructive Executed) locks its controls and renders an immutable past-tense receipt stored as language-neutral `{ code, params }`.

### 5.3 Multimodal Executive Flows Supported
- Whiteboard/sticky-note photo -> structured extraction -> Tier-2 editable batch task preview card (flagging unreadable handwriting).
- Org-chart/roster screenshot or PDF -> diff table against Workspace Hub members.
- Invoice/policy PDF -> visual Q&A + 1-click `[Ingest into Knowledge Hub]` button triggering `KnowledgeIngestWorkflow`.
- Dashboard anomaly screenshot -> reads metrics + checks KB + drafts P1 task card.

### 5.4 Chat Attachments API Contract (`/api/chat/attachments`)
- `POST /api/chat/attachments` (`multipart/form-data`, fields: `sessionId`, `file`): validates MIME (`image/png`, `image/jpeg`, `image/webp`, `application/pdf`, `text/plain`, `text/markdown`, `.docx`, `.xlsx`, `.csv`, `.pptx` for native Gemini chat analysis) and size (`<= 10 MiB` PDF/text, `<= 4 MiB` images/Office); stores in `KB_BUCKET` at `chat-attachments/${sessionId}/${fileId}`; returns `{ fileId, r2Key, filename, mimeType, sizeBytes }`.
- `GET /api/chat/attachments/:sessionId/:fileId`: streams stored binary from `KB_BUCKET` with `Content-Type` and `Cache-Control: private, max-age=3600`.
- `DELETE /api/chat/attachments/:sessionId/:fileId`: deletes draft attachment from `KB_BUCKET`.

## 6. Atomic Commit Sequence
- [x] **Commit 1 (WP1):** `548a737` — `feat(agent): add bilingual prompts, history hygiene, and HITL policy`
  - Files: `src/worker/agent/prompts.ts`, `hitl-policy.ts`, `history-hygiene.ts` + unit tests (`*.test.ts`)
  - Proof: `npm run test:unit` verifies post-RAG reply-language anchor, base64 stripping, and Tier 0-3 policy classification.
- [x] **Commit 2 (WP2):** `5df31d5` — `feat(agent): wire ExecutiveChatAgent DO, 11 plugin tools, attachments, and HITL approval test`
  - Files: `src/worker/agent/executive-chat-agent.ts`, `src/worker/agent/tools/*`, `src/worker/routes/chat-attachments.ts`, `src/plugins/*/index.ts`, `src/worker/index.ts`, `tests/worker/agent-hitl.worker.test.ts`
  - Proof: `npm run test:worker` verifies `ai@^7` + `@cloudflare/ai-chat@0.13.0` approval handshake, plugin-disabled tool exclusion, `web_search` graceful degradation, and `chatRecovery = true` class field.
- [x] **Commit 3 (WP3):** `b93780a` (+ reviewer fixes `357ca13`) — `feat(chat): build Executive Chat UI, live trace pills, Static GenUI, and Tier 1-3 HITL cards`
  - Files: `src/client/features/chat/**`, `src/client/App.tsx`, `src/client/lib/api.ts`, `messages/*.json`
  - Proof: `npm run verify:fast && npm run build` passes; `351` TR/EN keys 1:1 parity (`EN=351, TR=351`, zero missing); Tier-3 card uses distinct crimson-rail geometry with non-autofocused Approve.
- [x] **Commit 4 (Final — Live Deploy + Archive):** Deployed Version ID `c7b67432-c3b5-4af7-af15-a34252998ac7` (`133 ms` startup) to `https://agentic-executive.cewjh-i.workers.dev`, smoke-tested live endpoints (`/` `200`, `/api/health` `200`, spoofed MIME `400`, R2 upload `201` -> GET `200` `nosniff` + `Content-Disposition: attachment` -> DELETE `200`, `/agents/executive-chat-agent/smoke-session/get-messages` `[] 200`), archived `006-agent-core-hitl-and-genui.md`, updated `docs/NOW.md`.
  - Proof: Live smoke checks green; Blind Reviewer `e6e44536-3d4a-4135-bed1-b0bf7675af5d` -> `VERDICT: PASS`.

## 7. Pitfalls & Platform Guardrails
- Always set `chatRecovery = true` as a class field on `ExecutiveChatAgent`, never inside `onStart()`.
- Persist `locale` and `replyLanguageMode` in DO state (never rely on `AsyncLocalStorage` across WebSocket frames!).
- If passing `env.GEMINI_API_KEY` directly into `createGoogleGenerativeAI`, always pass `{ vendorKey: "request" }` to `createAI`.
- Validate attachment size & MIME server-side before `KB_BUCKET.put()` (no unbounded message payloads in DO SQLite).
- Never auto-focus destructive Tier-3 Approve buttons; test that `Enter` does not accidentally confirm.

## 8. Orchestration & Verification Checkpoints
- **WP1 (Prompts, Hygiene, HITL Policy + Unit Tests)** — independent, fast.
- **WP2 (Agent DO + Tools + Attachments + Approval Handshake Worker Test)** — runs after WP1; **blocks WP3 until the AI SDK v7 / `@cloudflare/ai-chat@0.13.0` approval handshake passes!**
- **WP3 (Executive Chat UI + GenUI + HITL Cards)** — runs after WP2 contract lock.
- **Checkpoint Loop:** Blind Reviewer after WP1+WP2 and after WP3 (`VERDICT: PASS` / `BLOCKED` -> Fix -> Re-Review until `PASS`) -> `npm run verify:fast && npm run build` -> Pre-flight sync into Plan `007` -> Archive `006`.

## 9. Completion Notes & Verified Baselines
- **Deployed Version:** `c7b67432-c3b5-4af7-af15-a34252998ac7` (`133 ms` startup) at `https://agentic-executive.cewjh-i.workers.dev`.
- **Verification:** `npm run verify:fast` (`13/13` test files, `44/44` tests passed, Biome `115` files / `0` errors/warnings), `npm run build` clean, `HEX_HITS []`, TR/EN 1:1 parity (`351/351` keys).
- **Blind Reviewer Gate:** `e6e44536-3d4a-4135-bed1-b0bf7675af5d` -> Round 1 `BLOCKED` (1 BLOCKER, 9 MAJOR, 11 MINOR) -> Fixed in `357ca13` + 1-line `liveMem` lookup polish in `MessageList.tsx` -> Round 2 **`VERDICT: PASS`**.
- **Verified Live Smoke:** `ROOT=200`, `HEALTH=200`, `SPOOF_MIME_STATUS=400`, `ATT_UPLOAD=201` -> `ATT_GET=200` (`nosniff`, `Content-Disposition: attachment`) -> `ATT_DELETE=200`, `DO_GET_MESSAGES=[] 200`.
- **Deferred Non-Blocking Follow-Ups for Plan 007 / Post-v1:** End-to-end live WS chat turn smoke check (once `GEMINI_API_KEY` secret is configured), `UndoReceiptBar` reload persistence (needs audit lookup endpoint), DO/R2 cleanup on thread deletion, `.pptx` ingest UX hint, batch undo for `workspace_bulk_reassign`, and unused legacy i18n keys cleanup.
