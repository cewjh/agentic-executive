# Plan: Repo Harness & Architecture Bootstrap

## 1. Objective & Explicit Non-Goals
- **Goal:** Bootstrap the greenfield `agentic-executive` repository with its complete `repo-harness` agent context system (`AGENTS.md`, `docs/NOW.md`, `docs/ARCHITECTURE.md`, `docs/INVARIANTS.md`, `.agents/skills/*`), zero-dependency POSIX git hooks, and a synced private GitHub repository (`cewjh/agentic-executive`).
- **Non-Goals (Do Not Build):**
  - No `package.json`, application code, UI components, or `.github/workflows/ci.yml` (deferred until UI/UX design `docs/DESIGN.md` is finalized in Milestone 2 and detailed build plans are written).
  - No live Cloudflare resource provisioning (D1, Vectorize, R2, AI Gateway, Workflows).
  - No `docs/DESIGN.md` or visual mockups (Milestone 2).

## 2. Environment & Locked Decisions
- **OS / Shell:** Windows (PowerShell 5.1) + Git for Windows (`git 2.55.0.windows.3`, bundled POSIX `sh.exe`).
- **Workspace:** `c:\Users\SEMIH\Desktop\dev\agentic-executive` (branch `main`).
- **GitHub Identity & Remote:** User `cewjh` (id `70591730`), repo-local `user.email` `70591730+cewjh@users.noreply.github.com`, private remote `https://github.com/cewjh/agentic-executive.git` (created via GitHub MCP `create_repository`).
- **Cloudflare Account:** Authenticated Cloudflare account — verified access to Workers, D1, Vectorize v2, R2 (already active), Workflows, Queues, and AI Gateway.
- **Locked Stack & Architecture (Dec 2026 Verified):**
  - Single Cloudflare Worker (`compatibility_date >= "2026-08-04"`, 64 MiB bundle limit) serving **React 19 + Vite (`@cloudflare/vite-plugin`) + Hono** + Workers Static Assets (`run_worker_first: ["/api/*", "/agents/*"]`).
  - Agent runtime: **Vercel AI SDK v7** (`ai@^7.1.15`, `@ai-sdk/google@^4`, `@ai-sdk/react@^4`) + **Cloudflare Agents SDK** (`agents@0.37.1` with `createAI` + `AIChatAgent` on DO SQLite, `@cloudflare/ai-chat@0.13.0`, exact versions pinned).
  - Models: `gemini-3.5-flash-lite` primary (AI Gateway provider-native `/google-ai-studio` BYOK) -> `@cf/google/gemma-4-26b-a4b-it` fallback (Workers AI ZDR, 10k Neurons/day Free). Optional fast text model: `@cf/zai-org/glm-4.7-flash`.
  - Single locked embedding model: **`@cf/google/embeddinggemma-2`** (native 768d, EN+TR TR-TEB 64.29, multimodal, ZDR, 154 Neurons/M). Never fall back between embedding models.
  - Data & RAG: D1 + FTS5 (BM25 RRF hybrid), two separate Vectorize v2 indexes (`kb-docs`, `kb-memories`) with zero Vectorize metadata hard-filters + D1 Tombstone + `deleteByIds()` + D1 `status = 'active'` hydration, R2 for raw binaries, Cloudflare Workflows + `env.AI.toMarkdown()` + `WorkflowInstance.subscribe()` SSE.
  - Marketplace v1 (3 plugins via typed TS `ExecutivePlugin` contract + D1 `installed_plugins`): `Workspace Hub` (unified Tasks + Team, default-on, toggleable), `Knowledge Hub` (Documents + Memories, default-on, toggleable), `Web Research` (`env.AI.websearch()` BYOK, default-on, toggleable, graceful degradation).
  - UX & Safety: Structured-Hybrid Chat, Level-1 Tool-Bound Static GenUI (optional Phase 2 read-only `json-render`), semantic live status streaming (`ToolUIPart` + `ReasoningUIPart` + transient `data-status`), 4-tier deterministic server/tool-code HITL policy, 4-step selective memory conflict detection.
  - Observability, Testing & CI: Langfuse JS v6 (`@langfuse/otel`, `@langfuse/vercel-ai-sdk@6.2.0`, `@langfuse/client@6.2.0`) with `BasicTracerProvider` + `exportMode: "immediate"` + `ctx.waitUntil(forceFlush())` + local `langfuse-lite`; Tier 1 `Vitest 4` + `@cloudflare/vitest-plugin@^1.1.0` + `@msw/cloudflare` + `MockLanguageModelV4`; Tier 2/3 Langfuse Experiments (`langfuse/experiment-action@v1.0.14`) + Langfuse Online Evaluators + `Promptfoo` red-teaming; GitHub Actions (`cloudflare/wrangler-action@v4`, `wrangler preview`).

## 3. Ruled Out (Do Not Re-Propose)
- **Google A2UI:** Pins Zod v3 (collides with Zod v4), 97.4 kB `web_core` payload, no Vercel AI SDK adapter, `MALFORMED_FUNCTION_CALL` risk with fast models.
- **Mastra / LangGraph.js / OpenAI Agents SDK TS / Google ADK TS / VoltAgent / LlamaIndex.TS:** Runtime friction, bundle bloat, TCP hangs, missing WS/MCP on Workers, or vendor lock-in.
- **Vercel AI SDK v6:** Incompatible with Cloudflare `createAI` and `@langfuse/vercel-ai-sdk@6.2.0`.
- **Evalite:** Officially deprecated and archived on 2026-11-09.
- **DeepEval Python sidecar:** Unnecessary polyglot overhead for a pure TypeScript repo.
- **Split Task & User companion apps:** Doubles tool-call hops and creates orphaned referential state.
- **Internal MCP mesh for first-party plugins:** Unnecessary JSON-RPC/HTTP overhead inside a single Worker isolate.
- **Vectorize metadata-only soft-delete filtering:** Leaks zombie data on missed filters and wastes scarce 5M stored-dim Free quota.
- **Silent write-time LLM memory overwrites (Mem0 v1/v2):** Degrades memory accuracy by 20-26 points vs selective reconciliation.
- **Base64 binaries in D1 / DO SQLite:** Violates SQLite row/store intent; use R2 object references.
- **OpenTelemetry `NodeSDK` in Workers:** Targets Node.js 22+ and breaks/bloats Workers isolates.
- **`@cloudflare/vitest-pool-workers` & Lefthook on Windows:** Superseded by `@cloudflare/vitest-plugin` (Vitest 4+); Lefthook hits Windows global `core.hooksPath` and EDR issues.

## 4. Strict File Scope
- **Create:**
  - `.gitattributes`, `.gitignore`, `.githooks/commit-msg`, `.githooks/pre-commit`
  - `AGENTS.md`
  - `docs/NOW.md`, `docs/ARCHITECTURE.md`, `docs/INVARIANTS.md`
  - `docs/plans/active/001-repo-harness-and-architecture.md` (moved to `docs/plans/archive/` in final commit)
  - `docs/plans/active/.gitkeep`
  - `.agents/skills/plan-feature/SKILL.md`
  - `.agents/skills/orchestrate-work/SKILL.md`
  - `.agents/skills/git-workflow/SKILL.md`
  - `.agents/skills/handoff/SKILL.md`
  - `.agents/skills/testing-qa/SKILL.md`
- **Do Not Touch:** Any path outside `c:\Users\SEMIH\Desktop\dev\agentic-executive`.

## 5. Exact Contracts, Schemas & Symbols
- **Line & byte budgets:**
  - `AGENTS.md`: `< 150` lines.
  - `docs/NOW.md`: `< 60` lines AND `< 5120` bytes.
  - `.agents/skills/*/SKILL.md`: `< 500` lines each, YAML frontmatter with `name` (<= 64 chars) and `description` (<= 1024 chars).
- **Hook contracts:**
  - `.githooks/commit-msg`: POSIX `sh`, zero `\r` bytes, Conventional Commits regex.
  - `.githooks/pre-commit`: POSIX `sh`, zero `\r` bytes, gracefully skips pre-scaffold and runs `verify:fast` or `typecheck && test` once `package.json` exists.

## 6. Atomic Commit Sequence
- [x] **Commit 1:** `chore(git): initialize repo hygiene and zero-dep git hooks`
  - Files: `.gitattributes`, `.gitignore`, `.githooks/commit-msg`, `.githooks/pre-commit`
  - Proof: LF byte check (`0` CR bytes) + Git Bash `sh .githooks/commit-msg` rejects invalid and accepts valid header.
- [x] **Commit 2:** `docs(architecture): document locked system architecture and invariants`
  - Files: `docs/ARCHITECTURE.md`, `docs/INVARIANTS.md`, `docs/plans/active/001-repo-harness-and-architecture.md`
  - Proof: All locked decisions and ruled-out entries present; valid Mermaid `flowchart TD` syntax.
- [x] **Commit 3:** `chore(harness): add root AGENTS.md, NOW.md, and on-demand agent skills`
  - Files: `AGENTS.md`, `docs/NOW.md`, `.agents/skills/*/SKILL.md`
  - Proof: Programmatic PowerShell check verifying line/byte budgets and YAML frontmatter.
- [x] **Commit 4:** `docs(plans): archive bootstrap plan and advance NOW.md to UI/UX phase`
  - Files: `docs/plans/archive/001-repo-harness-and-architecture.md`, `docs/plans/active/.gitkeep`, `docs/NOW.md`
  - Proof: `git status` clean, `git log --oneline`, Blind Reviewer `VERDICT: PASS`, pushed to `origin/main`.

## 7. Pitfalls & Platform Guardrails
- Windows PowerShell 5.1 writes CRLF unless explicitly converted to LF UTF-8 (no BOM); always strip `\r` on `.githooks/*`.
- Repo-local `git config` must explicitly set `user.name`, `user.email`, and `core.hooksPath .githooks` because global config lacks identity and defaults to `master`.
- Never pass `--no-verify` to `git commit` or `git push`.

## 8. Orchestration & Verification Checkpoints
- **Work Packages:** Sequential single-owner bootstrap (Commit 1 -> Commit 2 -> Commit 3) since all docs share exact cross-links and budgets.
- **Checkpoint Loop:** Execute Commits 1-3 -> Programmatic budget/LF check -> Isolated read-only Blind Reviewer subagent (`VERDICT: PASS` or `BLOCKED (FAIL)` with `BLOCKER / MAJOR / MINOR`) -> Fix loop if blocked -> Archive plan + update `docs/NOW.md` (Commit 4) -> Create private GitHub repo via MCP & push `origin/main`.
