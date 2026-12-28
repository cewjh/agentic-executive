# Repository Guidelines for AI Agents

> Read [`docs/NOW.md`](./docs/NOW.md) and [`docs/INVARIANTS.md`](./docs/INVARIANTS.md) before starting non-trivial work.

## 1. Commands (Source of Truth)
- **Install:** `npm install` *(runs `scripts/setup-hooks.mjs` locally; skipped in CI)*
- **Dev:** `npm run dev` *(Vite + `@cloudflare/vite-plugin` + Paraglide v3)*
- **i18n Compile:** `npm run i18n:compile` *(generates `src/client/paraglide/`)*
- **Typecheck / Lint:** `npm run typecheck && npm run lint` *(Biome `noRestrictedImports` enforces module boundaries)*
- **Test (Tier 1 fast):** `npm test` *(`Vitest 5` + `@cloudflare/vitest-plugin@^1.13.0`; `test:unit` / `test:worker`)*
- **Build:** `npm run build` *(`vite build`)*
- **Deploy / CI-CD:** Pushing to `main` automatically runs `verify` (`verify:fast` + `build`) and `deploy` (remote D1 migrations + `cloudflare/wrangler-action@v4`) via [`.github/workflows/ci.yml`](./.github/workflows/ci.yml). Do **not** run manual `wrangler deploy` after pushing to `main` unless troubleshooting or explicitly requested.
- **Full Verify (required before commit/PR):** `npm run verify:fast`
- **Local DB:** `npm run db:migrate:local && npm run db:seed:local`
- **Types:** `npm run cf-typegen` *(`wrangler types`)*
- **Evals (Tier 2):** `Langfuse` JS v6 Experiments (`dataset.runExperiment()` + `langfuse-lite`; `Promptfoo redteam` & Online Evaluators post-v1) *(Plan 007)*

## 2. Planned Repository Map & Hard Boundaries
- `src/client/`: React 19 + Vite SPA (Chat, Level-1 Static GenUI cards, Marketplace, Workspace Hub, KB Inspector).
- `src/worker/`: Single Cloudflare Worker entry — Hono API routes, `AIChatAgent` Durable Object, Cloudflare Workflows (`toMarkdown` + ingestion), `createAI` + AI Gateway routing, Langfuse OTel (`BasicTracerProvider`).
- `src/plugins/`: Typed `ExecutivePlugin` modules (`workspace-hub`, `knowledge-hub`, `web-research`) backed by D1 `installed_plugins`.
- `src/shared/`: Pure TypeScript types, Zod v4 schemas, workload/overdue math, `Intl` helpers, and HITL risk-tier types shared by client and worker.
- `migrations/`: Expand-contract D1 SQL migrations (indexed `WHERE`/`JOIN`/FK columns).
- `evals/`: Pure-TS Langfuse golden dataset & experiment script (binary code graders + paired security cases + thin Gemini Faithfulness judge).
- **Forbidden imports:**
  - `src/shared/` must never import React/DOM, Hono, or Cloudflare Worker bindings.
  - `src/client/` must never import `src/worker/` or `src/plugins/` server implementations (communicate via HTTP/WebSocket API and `src/shared/` types).
  - First-party plugins must register via the `ExecutivePlugin` contract and enforce HITL in deterministic server code — never rely on prompt text alone.
  - Never import `@opentelemetry/sdk-node` (`NodeSDK`) in Worker code; never import `@cloudflare/vitest-pool-workers` (use `@cloudflare/vitest-plugin`).

## 3. Two-Stage Planning, Design Discipline & Orchestration Protocol
- **Tiny fixes (1–2 files, unambiguous scope):** Implement directly and verify.
- **Design & Research Discipline:**
  - **Smallest Complete Design:** Default to one unified mechanism that satisfies the request and all hard invariants; add extra modes, engines, phases, or abstractions only when a concrete bottleneck, platform limit, or isolation requirement justifies the permanent maintenance and UX cost.
  - **Lane Boundary:** Simplicity and conciseness apply strictly to architecture, code scope, and prose—never to reading specs/invariants, running verification tools, or reporting caveats.
  - **Lossless Synthesis & Closing Ruled-Out Summary:** Preserve every verified constraint, API/quota limit, and real risk from research verbatim; recommend the leanest design that satisfies them, and close every proposal/summary with a brief **Ruled Out** list covering rejected options, alternatives, or deferred cases (1-line reason + concrete re-evaluation trigger).
  - **Scoped Guardrails & Effort Scaling:** Enforce true invariants under the hood at system/trust boundaries without adding defensive friction that defeats the feature's core value; handle localized tasks in one pass and spawn subagents when independent parallel research, heavy context isolation, or an independent review gate pays for the overhead.
- **Non-trivial tasks (features, refactors, multi-file changes):**
  1. Investigate first; never guess paths, APIs, versions, or quotas.
  2. Present a concise **Summary Plan + WHY** in chat (closing with a brief **Ruled Out** summary) and wait for user approval.
  3. Write a self-contained, zero-history plan to `docs/plans/active/<slug>.md` (use `.agents/skills/plan-feature/SKILL.md`).
  4. Execute planned work via Orchestrator + isolated subagents + read-only Blind Reviewer (use `.agents/skills/orchestrate-work/SKILL.md`), staying strictly inside the plan's file scope.
  5. When finished, move the plan verbatim to `docs/plans/archive/`, update `docs/NOW.md`, and use `handoff` at milestone boundaries or before context reset.

## 4. Key Architecture Guardrails (Summary)
- Full rules live in [`docs/INVARIANTS.md`](./docs/INVARIANTS.md). Highlights:
  - Lock embeddings to `@cf/google/embeddinggemma-2` (`768d`) with mandatory text prefixes and **no prefix on media**.
  - Separate `kb-docs` and `kb-memories` Vectorize indexes; **no semantic hard-filters**; delete via `deleteByIds()` + D1 tombstone + `status = 'active'` hydration.
  - Store raw binaries in **R2** (never base64 in D1 / DO SQLite).
  - Keep `run_worker_first: ["/api/*", "/agents/*"]` so Static Assets remain free.
  - Use Vercel AI SDK v7 (`ai@^7`), pinned pre-1.0 `agents` / `@cloudflare/ai-chat`, and Zod v4 only.

## 5. Git, Testing & Safety Rules
- **Conventional Commits** (`feat(scope): ...`, `fix(scope): ...`, `docs(scope): ...`, `chore(scope): ...`). One logical change per commit.
- Hooks live in `.githooks/` (LF endings enforced by `.gitattributes`). **Never pass `--no-verify`** to `git commit` or `git push`.
- Pushing to `main` triggers automatic production CD (remote D1 migrations + Worker deploy via `.github/workflows/ci.yml`).
- Run Tier-1 verification after the final edit; never claim tests pass without observed output, and never lower test/eval thresholds or skip failing tests to force green CI.
- Secrets (`.env*`, `.dev.vars`), local SQLite/Langfuse files, and build outputs belong in `.gitignore` paths only.

## 6. On-Demand Documentation & Skills (Load Only When Needed)
- System Architecture & Ruled-Out Choices: [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)
- Design System, UI/UX & TR/EN i18n Spec: [`docs/DESIGN.md`](./docs/DESIGN.md)
- Engineering Invariants: [`docs/INVARIANTS.md`](./docs/INVARIANTS.md)
- Current State & Next Steps: [`docs/NOW.md`](./docs/NOW.md)
- Skills under `.agents/skills/`:
  - `plan-feature` — investigate, align, and write zero-history plans
  - `orchestrate-work` — subagent routing, Blind Reviewer gate, fix loops
  - `git-workflow` — branches, atomic commits, pre-commit checks
  - `handoff` — update `NOW.md` and archive plans for clean session resets
  - `testing-qa` — tiered Vitest 5, Playwright, and Langfuse v6 QA (`Promptfoo` post-v1)
