# Plan: UI/UX Design System, Workload Contract & TR/EN i18n Specification

## 1. Objective & Explicit Non-Goals
- **Goal:** Lock the complete Milestone 2 visual design system (**Nordic Slate Light + Obsidian Command Dark** with unified Precision Teal accent), shell layout, inline GenUI & HITL visual grammar, deterministic `Overdue` / `Team Workload %` math, and **TR/EN localization architecture (`Paraglide JS v3.5.1`)** in `docs/DESIGN.md`, then sync `docs/INVARIANTS.md`, `AGENTS.md`, and `docs/NOW.md`.
- **Non-Goals (Do Not Build):**
  - No `package.json`, source code, CSS files, fonts, or UI components (Milestone 3+).
  - No live Cloudflare resource provisioning or GitHub Actions workflows.
  - No M3 detailed implementation plans yet (follows M2 completion).

## 2. Environment & Locked Decisions
- **OS / Repo:** Windows (PowerShell 5.1), `c:\Users\SEMIH\Desktop\dev\agentic-executive`, branch `main` (`origin`: private `cewjh/agentic-executive`).
- **Visual Direction:** **Nordic Slate (Light)** + **Obsidian Command (Dark)** sharing one layout, one typeface pair (`Geist` + `Geist Mono`), and one unified single-accent hue (**Precision Teal**: `oklch(0.49 0.10 182)` / `~#0F766E` Light, `oklch(0.78 0.12 180)` / `~#2DD4BF` Dark with `#0B1215` dark ink, `<=5%` viewport pixels). Default follows OS `prefers-color-scheme` with Light fallback + instant Light/Dark/System switch.
- **Typography:** Self-hosted `Geist` (`geist@1.10.0`, OFL-1.1, `geist/css/sans.css`, `latin` + `latin-ext`) + `Geist Mono` (`geist/css/mono.css`). Narrow weight band (`400-550`), monotonic negative tracking (`-0.006em` to `-0.02em`), `12px` floor, `tabular-nums`, no CSS `text-transform: uppercase` on user-generated data, `font-variant-ligatures: no-common-ligatures` on UI text.
- **Shell Layout (Layout A):** Collapsible Slim Left Rail (`232px` >=1200px, `56px` icon rail 768-1199px, slide-over drawer <768px; `Cmd/Ctrl+\`) + Centered Executive Chat stage (`max-w-[720px]`) + On-Demand Resizable Right Split Side-Pane (`440px` default, `360px-52vw`, `[Expand Full]`, `[Close Esc]`).
- **Deterministic Workload & Overdue Contract:** Shared pure TS helpers in `src/shared/` compute `Overdue` (`due_date !== null && due_date < todayISO && status !== 'done' && status !== 'cancelled'`) and `Team Workload %` (`Math.round((SUM(active assigned estimated_hours ?? 4) / Math.max(1, weekly_capacity_hours)) * 100)`).
- **TR/EN i18n:** `@inlang/paraglide-js@^3.5.1` (`messages/en.json`, `messages/tr.json`) with 3 guardrails: (1) zero-reload `LocaleProvider` (`setLocale(next, { reload: false })` + `<html lang>` sync), (2) cookie-first strategy without `/tr/` URL prefixes, (3) local `./node_modules/@inlang/plugin-message-format/dist/index.js` + `outputStructure: "locale-modules"` (`experimentalPerLocaleBuild` disabled). Explicit `{ locale }` in DOs/Workflows, language-neutral `{ code, params }` persistence, and post-RAG reply-language anchor.

## 3. Ruled Out (Do Not Re-Propose)
- **`DM Sans`:** Missing OpenType `tnum` (tabular numerals cause numeric column jitter).
- **`Plus Jakarta Sans`:** Open `fi` ligature dot-loss bug (`#42`) corrupts Turkish words (*profil*, *fiyat*) unless `liga` is disabled.
- **`Satoshi` / `General Sans`:** Closed-source ITF Free Font License forbids subsetting/modification; Satoshi omits `600` weight.
- **`i18next` / `react-i18next`:** 18-30 kB gzip runtime and 112x heavier TypeScript type-check cost vs Paraglide v3.
- **`typesafe-i18n`:** Effectively abandoned as of July 2026.
- **URL `/tr/` locale prefixes:** Conflicts with Invariant #6 Static Assets SPA routing for zero SEO gain.
- **Permanent 3-column cockpit / top segmented switcher:** Wastes laptop viewport or breaks side-by-side chat+workspace inspection.
- **Pure `#000000` / `#FFFFFF`, emojis as structural icons, terracotta `#D97757`, purple-cyan neon gradients:** Generic AI-slop defaults.

## 4. Strict File Scope
- **Create:**
  - `docs/DESIGN.md`
  - `docs/plans/active/002-ui-ux-design-and-i18n.md` (moved to `docs/plans/archive/` after audit)
- **Modify:**
  - `docs/INVARIANTS.md` (append Invariants 14, 15, 16)
  - `AGENTS.md` (add 1 line linking `docs/DESIGN.md`)
  - `docs/NOW.md` (mark M1 & M2 complete, advance to M3)
- **Reference Only (Do Not Edit):**
  - `docs/ARCHITECTURE.md`
  - `.agents/skills/*`, `.githooks/*`, `.gitattributes`, `.gitignore`

## 5. Exact Contracts, Schemas & Symbols
- **Document sections in `docs/DESIGN.md`:** Aesthetic Identity & Theme Pairing; 3-Layer OKLCH Tokens (Light & Dark); Typography & Turkish Glyph Discipline; Shell Layout & 4 Product Surfaces (ASCII wireframe + microstate matrix); Inline GenUI, Live Status Streaming & HITL Visual Grammar; Deterministic `Overdue` & `Team Workload %` Contract; TR/EN Localization (`Paraglide JS v3.5.1` + Bilingual Agentic Policy); Accessibility & Web Interface Guidelines Checklist; Ruled Out (Design & i18n).
- **Budgets:** `AGENTS.md` `< 150` lines; `docs/NOW.md` `< 60` lines AND `< 5120` bytes; `.githooks/*` `0` CR bytes.

## 6. Atomic Commit Sequence
- [x] **Commit 1:** `docs(design): lock UI/UX design system, workload math, and TR/EN i18n spec`
  - Files: `docs/DESIGN.md`, `docs/plans/active/002-ui-ux-design-and-i18n.md`
  - Proof: All M2 locked decisions, token tables, wireframe, formulas, i18n guardrails, and ruled-out entries present.
- [x] **Commit 2:** `docs(harness): sync invariants, AGENTS.md, and NOW.md with M2 design spec`
  - Files: `docs/INVARIANTS.md`, `AGENTS.md`, `docs/NOW.md`
  - Proof: Programmatic PowerShell budget & LF check passes.
- [x] **Commit 3:** `docs(plans): archive M2 design plan and ready NOW.md for M3 build plans`
  - Files: `docs/plans/archive/002-ui-ux-design-and-i18n.md`, `docs/NOW.md`
  - Proof: Blind Reviewer `VERDICT: PASS`, `git status` clean, pushed to `origin/main`.

## 7. Pitfalls & Platform Guardrails
- Keep `docs/NOW.md` compact (< 60 lines / < 5 KB); compress bullets rather than exceeding limits.
- Ensure zero raw personal emails or secrets in any doc.
- Never pass `--no-verify` to `git commit` or `git push`.

## 8. Orchestration & Verification Checkpoints
- **Work Packages:** Single-owner sequential doc authoring (Commit 1 -> Commit 2) for cross-link and budget integrity.
- **Checkpoint Loop:** Commits 1-2 -> PowerShell budget/LF verification -> Read-only `blind-reviewer` audit (`VERDICT: PASS` or `BLOCKED (FAIL)`) -> Fix loop if blocked -> Archive plan + push `origin/main` (Commit 3).
