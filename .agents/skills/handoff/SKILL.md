---
name: handoff
description: Use at milestone completion, when long-session context rot sets in, or upon external blockers so a fresh session can resume cleanly with zero prior chat history.
---

# Handoff

Prepare the repository so a brand-new session can pick up immediately from disk alone.

## Steps
1. **Update `docs/NOW.md`** (strictly **< 60 lines / < 5 KB**):
   - Update `Last updated` date, `Current milestone`, ordered `Next, in Order` steps, `Locked Decisions`, and any `Open Questions` written out in full (never write "as discussed earlier").
2. **Sync Plans:**
   - Check off completed `[x]` boxes in `docs/plans/active/<slug>.md` and record any dead ends under `Ruled Out`.
   - Move completed plans verbatim to `docs/plans/archive/<slug>.md`.
3. **Update Standing Docs Only If Lasting Facts Changed:**
   - Update `docs/ARCHITECTURE.md`, `docs/INVARIANTS.md`, or `AGENTS.md` only when permanent rules/boundaries/decisions changed. Keep `AGENTS.md` `< 150` lines.
4. **Clean Commit & Opener:**
   - Verify `git status` is clean and all verified changes are committed (push if appropriate).
   - Return a crisp 2–3 line copy-paste opener telling the next session to read `docs/NOW.md` and proceed with the exact next milestone.
