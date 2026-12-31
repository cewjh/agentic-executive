# Plan 013: Sync Repo Harness with Decision Brief Approval Protocol

## 1. Objective & Explicit Non-Goals
- **Goal:** Bring the repo's agent harness (`AGENTS.md` §3, `plan-feature`, `orchestrate-work`) in line with the current global `repo-harness` plugin templates so every architecture/technology decision (and any costly, hard-to-reverse, data/security/visible-behavior decision) reaches the user as a **Decision Brief**, and **Ruled Out** can no longer hide options the agent rejected on its own.
- **Non-Goals:** No source code, test, CI, or `testing-qa` changes (`testing-qa` already contains the template's pre-push full E2E and post-release live-run rules). No `CLAUDE.md` / `.claude/skills/` bridges (user uses Antigravity only).

## 2. Environment & Locked Decisions
- Windows + PowerShell, Node/npm, branch `main` (in sync with `origin/main` at `f102bbf` before this plan).
- Source of truth: `C:\Users\SEMIH\.gemini\config\plugins\repo-harness\skills\setup-repo-harness\references\agents-md-template.md` (§1 Design & Research Discipline) and `skills-templates.md` (§1 plan-feature, §2 orchestrate-work).
- User approved: Orchestrator edits directly (3 doc files) + one read-only Blind Reviewer; single commit; push to `main` (triggers CI verify + auto-CD; docs-only change, no runtime impact).

## 3. Ruled Out (Do Not Re-Propose)
- `CLAUDE.md` + `.claude/skills/*` bridges — user does not use Claude Code; re-evaluate if Claude Code is adopted.
- Full Implementer-subagent orchestration — user chose direct edit + Blind Reviewer for this docs-only scope.

## 4. Strict File Scope
- **Create:** `docs/plans/active/013-harness-decision-brief-sync.md` (moved to `docs/plans/archive/` at the end)
- **Modify:** `AGENTS.md`, `.agents/skills/plan-feature/SKILL.md`, `.agents/skills/orchestrate-work/SKILL.md`, `docs/NOW.md`
- **Reference Only:** global `repo-harness` templates (paths above), `docs/INVARIANTS.md`
- **Do Not Touch:** everything else (`src/`, `tests/`, `.github/`, `.githooks/`, `.agents/skills/testing-qa|git-workflow|handoff`)

## 5. Exact Contracts
- `AGENTS.md` §3:
  - `Smallest Complete Design` gains: "This guides which option you recommend; it is never a reason to hide the others."
  - New `Decision Brief (the user decides)` bullet (template text, verbatim).
  - `Lossless Synthesis` keeps verbatim preservation **in the plan file**; chat carries only limits/risks that affect the choice; **Ruled Out** holds only options the user rejected/deferred or that break a hard constraint.
  - Non-trivial step 2: "with a **Decision Brief** for each open decision".
  - File stays `< 150` lines.
- `plan-feature` step 2: Decision Brief replaces "Concrete Options"; Ruled Out narrowed identically.
- `orchestrate-work`: Principle 3 adds "architectural decisions belong to the user"; Lifecycle 2 adds stop-and-report → Decision Brief rule.

## 6. Atomic Commit Sequence
- [x] **Commit 1:** `docs(harness): sync decision-brief approval protocol`
  - Files: all paths in §4 (plan archived in the same commit)
  - Proof: `npm run verify:fast`; `(Get-Content AGENTS.md).Count` `< 150`
- [ ] **Push:** `git push origin main` (user-approved), then confirm CI run status.

## 7. Pitfalls & Platform Guardrails
- Keep UTF-8 em dashes/arrows intact (edit via file tools, not PowerShell `Set-Content` defaults).
- Never pass `--no-verify`; pre-commit runs Tier-1.

## 8. Orchestration & Verification Checkpoints
- **WP1 (Orchestrator):** apply §5 edits.
- **Blind Reviewer (read-only):** diff vs templates for fidelity, scope, no contradictions with rest of `AGENTS.md` → `VERDICT: PASS` / `BLOCKED (FAIL)`; fix → re-review until `PASS`.
  - **Result:** `VERDICT: PASS` (3 MINOR). MINOR 1 fixed (`plan-feature` plan-file `Ruled Out` wording narrowed) → re-review `VERDICT: PASS`. MINOR 2 (Decision Brief trailing sentences merged into Lossless Synthesis instead of repeated) and MINOR 3 (pre-existing ASCII `!=`/`->` in `orchestrate-work` Principle 2) intentionally left as-is.
- **Gate:** `npm run verify:fast` → commit → push → CI check.
