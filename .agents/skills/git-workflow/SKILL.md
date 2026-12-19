---
name: git-workflow
description: Use when planning commits, creating branches, staging files, running git hooks, committing changes, or preparing pull requests.
---

# Git Workflow

Keep git history atomic, verifiable, and safe on Windows + CI.

## Steps
1. **Branching:** Use short-lived feature/chore branches off `main` (direct atomic commits on `main` only during initial bootstrap).
2. **Conventional Commits:** Use `<type>(<scope>): <description>` (`feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`). One logical change per commit.
3. **Pre-Commit Hygiene:**
   - Review `git status` and `git diff --cached` for secrets (`.env*`, `.dev.vars`, API keys), `.gitignore` leaks, CRLF issues in `.githooks/*`, or unrelated edits.
   - Ensure `core.hooksPath` points to `.githooks` (POSIX scripts with LF endings enforced by `.gitattributes`).
   - Run Tier-1 verification when `package.json` exists.
   - **Never pass `--no-verify`** to `git commit` or `git push`.
4. **Plan Sync:** Check off the matching `[x]` item in `docs/plans/active/<slug>.md` after each verified commit.
5. **PR & CI:** Open PRs targeting `main`; wait for GitHub Actions Tier-1 (`verify:fast && build`) and conditional Tier-2 evals on prompt/RAG changes before merging. Merges to `main` run expand-contract D1 migrations + `wrangler deploy` + live smoke check (no per-PR `wrangler preview` stacks in v1).
