---
name: plan-feature
description: Use when planning any non-trivial feature, module, UI milestone, or refactor in this repository before writing implementation code.
---

# Plan Feature

Follow the two-stage planning protocol so no non-trivial work proceeds on guesswork or hidden chat context.

## Steps
1. **Investigate First (Zero Assumptions):**
   - Read [`docs/NOW.md`](../../../docs/NOW.md), [`docs/INVARIANTS.md`](../../../docs/INVARIANTS.md), and relevant sections of [`docs/ARCHITECTURE.md`](../../../docs/ARCHITECTURE.md).
   - Handle 1–2 single-target lookups directly; for broad multi-file or multi-faceted live documentation research, unpack a concise criterion-based coverage floor (a minimal, scope-proportional set of unordered focus headings, not a ceiling) and delegate to a `read-only` research subagent per `orchestrate-work` Lifecycle #1.
2. **Chat Summary Plan (For User Approval):**
   - Apply **Design & Research Discipline** (`AGENTS.md` §3): preserve every verified constraint, API/quota limit, and real risk verbatim (never shortcut reading specs or verification for brevity); default to the smallest complete unified design and enforce true invariants at system boundaries without product-breaking defensive friction.
   - Present a concise, plain-language summary covering: Diagnosis, Recommended Design + **WHY**, Explicit Non-Goals, File Scope, and Concrete Options (only when genuine trade-offs remain).
   - Close with a brief **Ruled Out** summary listing rejected options, heavier alternatives, or deferred cases (1-line reason + concrete re-evaluation trigger; for an option already explained above, only its trigger).
   - Wait for explicit user approval before writing production code or executing large edits.
3. **Zero-History Plan File (For Execution):**
   - Write a self-contained plan to `docs/plans/active/<slug>.md` with:
     - Objective & Explicit Non-Goals
     - Environment & Locked Decisions (zero references like "as discussed above")
     - Ruled Out (dead ends not to re-propose, with 1-line reason + re-evaluation trigger if deferred)
     - Strict File Scope (Create / Modify / Reference Only / Do Not Touch)
     - Exact Contracts, Schemas & Symbols
     - Atomic Commit Sequence (`[ ]` checkboxes + Files + Proof command)
     - Pitfalls & Platform Guardrails
     - Orchestration & Verification Checkpoints (WPs + Blind Reviewer loop)
4. **Execute & Archive:**
   - Execute via `.agents/skills/orchestrate-work/SKILL.md`.
   - When complete and verified, move the plan verbatim to `docs/plans/archive/<slug>.md` and update `docs/NOW.md`.
