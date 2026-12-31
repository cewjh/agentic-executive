---
name: orchestrate-work
description: Use when executing any planned task (docs/plans/active/<slug>.md), multi-stage workflow, parallel work packages, or engineering audit requiring isolated subagents and a Blind Reviewer gate.
---

# Orchestrate Work

Route work across the Orchestrator and isolated subagents using three core principles.

## Core Decision Principles
1. **Noise Isolation (Context Hygiene):** Delegate broad multi-file scanning, heavy implementation/asset generation, verbose build/test logs, and live doc research to isolated subagents so intermediate noise is discarded on exit.
2. **Producer != Reviewer (Zero Bias):** Every non-trivial implementation **and every remediation fix pass** (even 1–2 files triggered by a review finding) must be audited by an independent `read-only` Blind Reviewer (`EnableWriteTools: false`). On `VERDICT: BLOCKED (FAIL)`, loop **`Fix (Implementer subagent) -> Re-Review (Blind Reviewer)`** until `VERDICT: PASS`.
3. **Coordination & Cost Balance:** Keep planning, architectural judgment, decomposition, synthesis, release execution, and user alignment in the Orchestrator; architectural decisions belong to the user. Execute standalone tiny, unambiguous 1–2 file fixes or quick lookups directly without unnecessary subagent overhead.

## Lifecycle
1. **Research & Plan:** Handle 1–2 single-target checks directly. Delegate broad codebase/web exploration to a `read-only` research subagent briefed by decision state: scope narrowly for **locked decisions**; for **open or multi-faceted questions**, supply **a minimal, scope-proportional set of ultra-concise, unordered, criterion-based focus headings** (no verbose elaboration or unrequested tool lock-in; preserve user constraints; include 1 **counter-evidence / unexpected findings** slot) as a **coverage floor, not a ceiling** — let the researcher start broad, follow emergent leads continuously, expand/merge/revise working headings, track dated primary evidence & conflicts cleanly, and stop when consecutive queries yield diminishing novel evidence (no near-duplicate repeats).
2. **Dev (Work Packages):** Parallelize independent WPs with disjoint file scopes; sequence dependent WPs sharing state or files. Give each Implementer exact paths, invariants, contracts, and return format — subagents start with zero chat history. If an approved decision cannot be carried out or a new one comes up, the Implementer stops that part and reports it; the Orchestrator brings it to the user as a **Decision Brief** (`AGENTS.md` §3).
3. **Blind Review & Fix Loop:** Run a `read-only` Blind Reviewer after each WP checking invariants (`docs/INVARIANTS.md`), file scope, contracts, security, and proof output (`VERDICT: PASS` or `BLOCKED (FAIL)` with `BLOCKER / MAJOR / MINOR`). Route findings to a Fix Implementer and re-verify until `PASS`.
4. **Final Audit & Atomic Ship:** Run full deterministic + integration gates, pass Final Release Audit (`PASS`), apply backward-compatible expand-contract D1 migrations atomically with `wrangler deploy`, and verify live post-deploy smoke E2E.
