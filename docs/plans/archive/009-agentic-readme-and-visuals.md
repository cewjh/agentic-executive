# Plan 009: Agentic-First README & Live Visual Assets

## 1. Objective & Explicit Non-Goals
- **Goal:** Create a senior systems-engineering `README.md` matching the evidence-backed structure and tone of `cewjh`'s showcase repositories (`decision-guardrail`, `overbid`, `guess-image`) while putting **Agentic Systems Engineering** front-and-center, supported by 4 crisp live screenshots stored in `docs/assets/`, verified by a read-only Blind Reviewer, validated with `npm run verify:fast` and `npm run eval:experiment`, and committed cleanly as `docs(readme): add architecture, evaluation, and quickstart README`.
- **Explicit Non-Goals:**
  - Zero edits to runtime, test, schema, CI, or config files (`src/**`, `migrations/**`, `evals/**`, `tests/**`, `package.json`, `wrangler.jsonc`, `biome.json`, `.github/**`).
  - Zero persistent mutations to production D1/DO/R2/Vectorize state during live screenshot capture (never approve/confirm HITL cards; always delete temporary chat threads).
  - No `git push` (pushing to `main` triggers automatic production CD via `.github/workflows/ci.yml`).
  - No `LICENSE` badge or license claim (no `LICENSE` file exists in this repository).

## 2. Environment & Locked Decisions
- **Live Target:** `https://agentic-executive.cewjh-i.workers.dev` (viewport `1440x900`, `deviceScaleFactor: 2`).
- **Visual Assets (`docs/assets/`):**
  1. `docs/assets/agent-chat-genui-hero.png` — Nordic Slate Light: live Executive Chat with `ActivityTracePill`, inline schema-enforced `render_ui` GenUI KPI/chart card, and concise executive takeaway.
  2. `docs/assets/agent-hitl-guardrail.png` — Obsidian Command Dark: server-enforced Tier 3 HITL blocking card (`DestructiveImpactCard`) awaiting decision (captured without clicking Approve/Confirm).
  3. `docs/assets/workspace-hub-workload.png` — Obsidian Command Dark: Workspace Hub Team & Workload view matching the live demo DB (`42` tasks / `5` active / `6` fictional members: `Mert 30%`, `Deniz 20%`, `Elif 15%`, `Alex 13%`, `Selin 10%`, `Maya 0%`, `0` overdue P0; `scripts/seed.sql` provides the local `115%` critical-capacity fixture).
  4. `docs/assets/knowledge-hub-rag.png` — Nordic Slate Light: Knowledge Hub view (Documents/Memories dual-store inspector).
- **Capture Script Location:** Stored strictly outside the repository at `<artifactDir>/scratch/capture-readme-screenshots.mjs`.
- **README Architecture & Positioning:**
  - Written in concise, evidence-backed English matching `decision-guardrail` / `overbid` / `guess-image`.
  - **Agentic Runtime & Orchestration Architecture** is the centerpiece section (Mermaid `flowchart LR`, durable 50-step `AIChatAgent` loop, 13-tool `ExecutivePlugin` surface + Standalone Mode, deterministic 4-tier server-side HITL + screenshot, prompt-cache-safe dynamic KB manifest + zero-zombie hybrid RAG + 4-step Mem0-v3 memory reconciliation + post-RAG language anchor, flat schema-enforced `render_ui` GenUI + R2 attachment/base64 hygiene).
  - Covers `At a Glance` operational/security contract, 2-column Companion Surfaces showcase, `Key Engineering Decisions, Trade-offs & What We Ruled Out`, `Evaluations, Observability & Quality Baselines` (`verify:fast`, `eval:experiment`, live Playwright + `axe-core` WCAG AA), `Tech Stack` (verified from `package.json` & `wrangler.jsonc`), `Verification, CI/CD Gates & Agent Harness`, collapsible `Repository Structure`, `Known Limitations & Non-Goals`, `Running Locally`, and `Further Documentation`.
- **Commit Message:** `docs(readme): add architecture, evaluation, and quickstart README` (hooks active, never `--no-verify`).

## 3. Ruled Out (Do Not Re-Propose)
- Committing one-off Playwright capture scripts into the repository.
- Approving/confirming live mutations on `workers.dev` to capture screenshots.
- Using stale pre-scaffold dependency versions (e.g., `Vitest 4` instead of verified `Vitest 5.1.2`).
- Adding a license badge or referencing hiring/recruiting in README prose or commit messages.

## 4. Strict File Scope
- **Create:**
  - `docs/plans/active/009-agentic-readme-and-visuals.md` (archived to `docs/plans/archive/009-agentic-readme-and-visuals.md` at close-out)
  - `docs/assets/agent-chat-genui-hero.png`
  - `docs/assets/agent-hitl-guardrail.png`
  - `docs/assets/workspace-hub-workload.png`
  - `docs/assets/knowledge-hub-rag.png`
  - `README.md`
- **Modify:**
  - `docs/NOW.md` (at close-out, keeping `<60` lines & `<5 KB`)
- **Reference Only:**
  - `docs/ARCHITECTURE.md`, `docs/INVARIANTS.md`, `docs/DESIGN.md`, `package.json`, `wrangler.jsonc`, `biome.json`, `.github/workflows/*.yml`, `src/**`, `evals/**`, `tests/**`
- **Do Not Touch:**
  - `src/**`, `migrations/**`, `evals/**`, `tests/**`, `package.json`, `wrangler.jsonc`, `biome.json`, `.github/**`, `.githooks/**`

## 5. Exact Contracts & Verification
- **Link Integrity:** Every relative Markdown link (`./...`) and image path in `README.md` must resolve to an existing file on disk.
- **Fact & Metric Accuracy:** Exact counts/versions cross-checked against `package.json`, `npm run verify:fast`, `npm run eval:experiment`, and source files.
- **Live Safety:** After screenshot capture, verify via `GET /api/workspace/users` (or `/api/workspace/tasks`) that the live workspace users (`Alex Rivera`, `Deniz Kaya`, `Elif Demir`, `Maya Lin`, `Mert Arslan`, `Selin Yılmaz`) and task count remain intact, and visually inspect all 4 PNGs via `read_file`.

## 6. Atomic Commit Sequence
- [x] **Commit 1:** `docs(readme): add architecture, evaluation, and quickstart README`
  - Files: `README.md`, `docs/assets/*.png`, `docs/plans/archive/009-agentic-readme-and-visuals.md`, `docs/NOW.md`
  - Proof: Link-check script PASS, visual inspection of all 4 PNGs PASS, `npm run verify:fast` PASS, `npm run eval:experiment` PASS (`30/30`), read-only Blind Reviewer `VERDICT: PASS`, clean `git status`.

## 7. Pitfalls & Platform Guardrails
- **PowerShell 5.1:** Use `;` (not `&&`) and check `$LASTEXITCODE`.
- **Live HITL Safety:** Never click Approve/Confirm on live approval cards; always delete temporary chat threads after capturing screenshots.
- **No Unpushed Auto-CD Trigger:** Do not run `git push`.

## 8. Orchestration & Verification Checkpoints
- Write Plan 009 -> Capture & visually inspect 4 live screenshots -> Author `README.md` -> Run link check, `npm run verify:fast`, `npm run eval:experiment` -> Run read-only Blind Reviewer (`EnableWriteTools: false`) -> Fix any BLOCKER/MAJOR findings and re-review until `PASS` -> Archive Plan 009 verbatim to `docs/plans/archive/`, update `docs/NOW.md`, commit cleanly.

## 9. Completion Notes & Verified Baselines
- **Visual Assets (`docs/assets/`):**
  - `agent-chat-genui-hero.png` (`316 KB`) — Nordic Slate Light live `render_ui` dashboard (`Completed 3 step(s) >`, `42` total / `5` active / `35h` / `0` overloaded, `Mert 30%`, `Deniz 20%`, `Elif 15%`, `Alex 13%`, `Selin 10%`, `Maya 0%`, DonutChart `1+3+1+0+0+37=42`).
  - `agent-hitl-guardrail.png` (`176.4 KB`) — Obsidian Command Dark Tier-3 crimson-rail blocking card (`Confirm member removal` for `Deniz Kaya` → `Maya Lin`; never approved).
  - `workspace-hub-workload.png` (`205.8 KB`) — Obsidian Command Dark Workspace Hub `Team & Workload` view matching hero chart metrics verbatim.
  - `knowledge-hub-rag.png` (`142.7 KB`) — Nordic Slate Light dual-store Knowledge Hub inspector (`0 / 0` live state).
- **Live Safety Check:** Removed non-seed live users and confirmed all 6 fictional demo users (`Alex Rivera`, `Deniz Kaya`, `Elif Demir`, `Maya Lin`, `Mert Arslan`, `Selin Yılmaz`) intact after screenshot capture; scratch Playwright scripts kept outside the repository.
- **Verification Baselines:**
  - Relative link & image check: `32/32` resolved (`missing: []`).
  - `npm run verify:fast`: PASS (`biome check .`: `134` files / `0` errors; `vitest run`: `20/20` files, `85/85` tests — `60` unit + `25` worker).
  - `npm run eval:experiment`: PASS (`agentic-executive-golden-v1`, `30/30`: `deterministic=1`, `zero_zombie=1`, `paired_security=1`).
- **Blind Reviewer Gate:** `acafd522-f9af-4e2f-931f-e3b30ca64350` → **`VERDICT: PASS`** (`0` BLOCKER, `0` MAJOR after remediation pass).
- **Deferred Non-Blocking Follow-Up:** Verify why `DestructiveImpactCard`'s `payload.preview` blast-radius count badges did not render on the live WS turn captured in `docs/assets/agent-hitl-guardrail.png` (check whether `@cloudflare/ai-chat@0.13.0` drops/truncates `approval.reason` or whether `getUserDeletePreview` threw during that turn).
