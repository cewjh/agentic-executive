# Engineering Invariants — Agentic Executive

Non-negotiable constraints enforced by tests, hooks, CI, and Blind Reviewer audits. If code violates an invariant, **fix the code — never relax the invariant**.

1. **Single Locked Embedding Model & Mandatory Prefixes:**
   Use `@cf/google/embeddinggemma-2` (native `768d`) exclusively for all vector indexes. Never dynamically fall back to a different embedding model (incompatible latent spaces corrupt retrieval). Apply `task: search result | query:` / `title: {title || "none"} | text:` for asymmetric RAG (`kb-docs`), `task: sentence similarity | query:` for symmetric memory checks (`kb-memories`), and **no prefix** for media inputs.

2. **Zero Vectorize Semantic Hard-Filters & Zero-Zombie Hydration:**
   Never hard-code semantic/category metadata filters on Vectorize queries. On delete/supersede, update D1 authority state first (`status = 'deleted' | 'superseded'`, retaining text for `[Undo]`) and physically delete vectors via `deleteByIds()`. On every vector read, over-fetch (`topK: k + 5`) and hydrate text from D1 with `WHERE id IN (...) AND status = 'active'` to stay 0ms consistent across Vectorize's async WAL window.

3. **Separate Knowledge Stores:**
   Keep uploaded files (`kb_documents` → `kb-docs` index) and conversational facts/rules (`kb_memories` → `kb-memories` index) in separate tables and Vectorize indexes. Never silently overwrite a conflicting memory — ambiguous contradictions must surface a HITL conflict card (`CONFLICT`).

4. **R2 for Binaries — Never Base64 in SQLite:**
   Store uploaded PDFs, Office documents, and images in Cloudflare R2 and store only R2 object keys/metadata in D1 and DO SQLite rows. Strip or summarize raw base64 image payloads from multi-turn LLM history after initial analysis.

5. **Cloudflare Workers Langfuse OTel Pattern:**
   Never import `@opentelemetry/sdk-node` (`NodeSDK`) in Worker code. Use `BasicTracerProvider` from `@opentelemetry/sdk-trace-base` + `LangfuseSpanProcessor({ exportMode: "immediate", compression: "none" })` + `ctx.waitUntil(forceFlush())`. End streaming spans inside `onEnd`/`onError` before flushing. Always use `langfuse-lite` for local dev/CI smoke runs.

6. **Static Assets Quota Protection:**
   Always configure Workers Static Assets with `not_found_handling: "single-page-application"` and route-scoped `run_worker_first: ["/api/*", "/agents/*"]`. Never set `run_worker_first: true` globally (burns the 100k/day Worker invocation quota on JS/CSS/image requests).

7. **Deterministic Server-Side HITL Enforcement:**
   Risk tiers (Tier 0–3) and approvals must be enforced in deterministic server/tool code (including dry-run blast-radius checks for Tier 3) — never rely on system-prompt wording (`"ask before deleting"`) alone.

8. **Workers AI Gemma 4 Serving Safety (`cloudflare/ai#561`):**
   When invoking `@cf/google/gemma-4-26b-a4b-it`, always use `stream: true`, default to `tool_choice: "auto"` (avoid `"required"` on long contexts), allocate generous `max_completion_tokens` (`>= 2048`), and validate tool-call arguments with Zod plus 1 retry.

9. **AI SDK v7 & Pinned Pre-1.0 Packages:**
   Stay on Vercel AI SDK v7 (`ai@^7`) for compatibility with `createAI` (`agents/models/ai-sdk`) and `@langfuse/vercel-ai-sdk@6.2.0`. Pin exact versions for pre-1.0 packages (`agents`, `@cloudflare/ai-chat`). Do not install Zod v3 alongside Zod v4.

10. **Expand-Contract D1 Migrations & Indexed Queries:**
    Every `WHERE`/`JOIN`/foreign-key column in D1 must be indexed (Free Tier daily row-read limits hard-fail). All D1 migrations applied before `wrangler deploy` must be backward-compatible (expand-then-contract) so live Workers stay healthy during rollout. Keep preview D1/Vectorize IDs strictly isolated from production.

11. **Tiered Verification & Test Isolation Guardrails:**
    - Use `Vitest 4` + `@cloudflare/vitest-plugin` (NOT `@cloudflare/vitest-pool-workers`). Storage isolation is **per test file** — clean up state in `beforeEach`/`afterEach`.
    - Run deterministic Tier-1 tests before any LLM-judge eval.
    - Never lower eval thresholds, skip failing tests, or weaken assertions inside the same change to force green CI.
    - Never pass `--no-verify` to `git commit` or `git push`.

12. **Graceful Degradation for Optional BYOK Secrets:**
    External search (`Web Research`) must degrade cleanly to an informative `"API key required"` state when no search provider key secret is configured — missing optional keys must never crash chat or fail app startup.

13. **Privacy Boundary Awareness:**
    Unpaid Gemini Free Tier is permitted **only** for demo/non-confidential data outside EEA/UK/CH. Never silently spill confidential/ZDR-marked sessions to unpaid Gemini Free Tier.
