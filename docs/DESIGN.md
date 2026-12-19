# Design System & Localization Spec — Agentic Executive

> Status: **Locked (Milestone 2, Dec 2026)** · Companion docs: [`ARCHITECTURE.md`](./ARCHITECTURE.md) · [`INVARIANTS.md`](./INVARIANTS.md) · [`NOW.md`](./NOW.md).

## 1. Aesthetic Identity & Theme Pairing

- **Visual Direction:** **Nordic Slate (Light Mode)** + **Obsidian Command (Dark Mode)** unified under a single architectural language: stepped tonal surfaces, surgical `1px` low-alpha hairlines, zero shadows on resting cards, narrow-band `Geist` typography, and one restrained brand accent (**<= 5% of viewport pixels**).
- **Unified Single Brand Accent — Precision Teal:**
  - Light: `oklch(0.49 0.10 182)` (`~#0F766E`, white foreground `#FFFFFF`, >= 5.2:1 contrast)
  - Dark: `oklch(0.78 0.12 180)` (`~#2DD4BF`, dark ink `#0B1215`, >= 9.5:1 contrast; zero outer neon glow)
  - Isolated exclusively behind `--accent-primary` so changing brand hue takes 2 lines.
- **Default Theme Policy:** Respect OS `prefers-color-scheme` on first visit, falling back to **Nordic Slate (Light)** when unset (daytime cognitive/reading efficiency advantage), paired with an instant 1-click **Light / Dark / System** switch in the bottom left rail and `Cmd/Ctrl+K` command palette.

## 2. Three-Layer OKLCH Design Token Architecture

Build tokens in **OKLCH** (Tailwind v4 native) using **Primitive → Semantic → Component** layers. Components never hardcode raw hex values.

### 2.1 Semantic Surface, Ink & Border Tokens

| Token | Light Mode (`Nordic Slate`) | Dark Mode (`Obsidian Command`) | Role |
| :--- | :--- | :--- | :--- |
| `--bg-rail` | `oklch(0.968 0.006 248)` (`~#F1F5F9`) | `oklch(0.145 0.007 260)` (`~#0C0E12`) | Slim left navigation rail |
| `--bg-canvas` | `oklch(0.985 0.003 248)` (`~#F8FAFC`) | `oklch(0.168 0.007 260)` (`~#111317`) | Primary chat & workspace stage |
| `--bg-surface` | `oklch(0.998 0.001 248)` (`~#FFFFFF`) | `oklch(0.205 0.008 260)` (`~#181B21`) | Cards, composer, split side-pane |
| `--bg-surface-active` | `oklch(0.935 0.009 248)` (`~#E2E8F0`) | `oklch(0.245 0.009 260)` (`~#1F232B`) | Active rail row, hover tint |
| `--ink-primary` | `oklch(0.190 0.025 255)` (`~#0F172A`) | `oklch(0.945 0.006 255)` (`~#ECEFF4`) | Body & heading ink (no `#000`/`#FFF` halation) |
| `--ink-secondary` | `oklch(0.450 0.028 255)` (`~#475569`) | `oklch(0.670 0.015 260)` (`~#8E95A5`) | Secondary labels, meta (>= 4.5:1) |
| `--border-hairline` | `rgba(15, 23, 42, 0.08)` | `rgba(255, 255, 255, 0.08)` | `1px` resting structural divider |
| `--border-strong` | `rgba(15, 23, 42, 0.18)` | `rgba(255, 255, 255, 0.18)` | Inputs, interactive control edge (>= 3:1) |
| `--accent-primary` | `oklch(0.49 0.10 182)` (`~#0F766E`) | `oklch(0.78 0.12 180)` (`~#2DD4BF`) | Primary CTA, send icon, focus ring |
| `--accent-primary-ink` | `#FFFFFF` | `#0B1215` | Text on primary accent buttons |
| `--status-safe` | `oklch(0.55 0.13 162)` (`~#059669`) | `oklch(0.77 0.14 162)` (`~#34D399`) | Tier-1 Undo, verified, `<75%` workload |
| `--status-warn` | `oklch(0.55 0.15 62)` (`~#B45309`) | `oklch(0.77 0.16 70)` (`~#F59E0B`) | Tier-2 Plan rail, conflict, `100–110%` overloaded |
| `--status-danger` | `oklch(0.50 0.19 25)` (`~#B91C1C`) | `oklch(0.71 0.16 25)` (`~#F87171`) | Tier-3 Destructive rail, P0 overdue, `>110%` overloaded |
| `--status-neutral-bar` | `oklch(0.50 0.02 255)` (`~#64748B`) | `oklch(0.62 0.02 255)` (`~#94A3B8`) | `75–99%` near-capacity workload bar |

### 2.2 Spacing, Radius & Elevation
- **Spacing Rhythm:** `4px / 8px` scale (`4, 8, 12, 16, 20, 24, 32, 48`). Density ~6/10 (balanced executive clarity).
- **Radii:** Inputs/buttons `6px–8px`, inline cards & side-pane cards `10px`, composer `12px`, compact status pills `9999px` (no bubbly `24px` cards everywhere).
- **Elevation Discipline:** Resting cards, Kanban columns, tables, and rails use **zero drop shadows** (`1px` hairline + stepped surface lightness). Reserve 2-layer tinted shadows strictly for floating overlays (popovers, dropdowns, modals, `Cmd/Ctrl+K`).
- **Component Tokens Example:** `--card-bg: var(--bg-surface);`, `--card-border: var(--border-hairline);`, `--hitl-tier3-rail: 3px solid var(--status-danger);`, `--btn-primary-bg: var(--accent-primary);`.

## 3. Typography & Turkish Glyph Discipline

- **Font Pairing (OFL-1.1, self-hosted via Vite static assets — zero third-party Google Fonts roundtrip):**
  - **UI & Chat Sans:** **`Geist`** (`geist@1.10.0`, `geist/css/sans.css`, variable `100–900`, 513 languages incl. native Turkish `ç ğ ı İ ö ş ü`, `locl` + `tnum`). Always include `latin` + `latin-ext` subsets.
  - **Monospace (IDs, durations, traces, diffs, citations):** **`Geist Mono`** (`geist/css/mono.css`, `tnum` fixed alignment).
- **Type Scale & Narrow Weight Band (ban `700`/`800` in UI chrome):**
  - Page / Surface Title: `20px` / `lh 1.25` / `weight 550` / `tracking -0.02em`
  - Section / Card Title: `15px` / `lh 1.35` / `weight 520` / `tracking -0.012em`
  - Chat Prose / Body: `14.5px–15px` / `lh 1.60` / `weight 400` / `tracking -0.006em` (`max-width: 720px`)
  - Dense UI / Table / Kanban Row: `13.5px–14px` / `lh 1.40` / `weight 400–500`
  - Metadata / Badge / Trace Pill: `12px` (**strict minimum floor**) / `lh 1.33` / `weight 450–500` / `font-variant-numeric: tabular-nums`
- **Mandatory Turkish Rendering Rules:**
  1. **Never apply CSS `text-transform: uppercase`** to user-generated strings (task titles, member names, KB titles) — preserves Turkish `i`/`İ` and `ı`/`I` distinctions.
  2. Always keep `document.documentElement.lang` synced (`"tr"` / `"en"`), and use `.toLocaleUpperCase(bcp47)` / `.toLocaleLowerCase(bcp47)` in JS/TS for display text.
  3. Set `font-variant-ligatures: no-common-ligatures;` on UI chrome to prevent `fi`/`ffi` dot merging in Turkish words (*profil*, *fiyat*, *fikir*).
- **Icons:** **Phosphor (`@phosphor-icons/react`)**, `1.5px` stroke monochrome vector icons (`16px` nav/inline, `20px` header). **Zero emojis as structural icons.** Consistent outline vs filled hierarchy.

## 4. Shell Layout, Breakpoints & 4 Product Surfaces

### 4.1 Layout A — Collapsible Left Rail + Primary Stage + On-Demand Split Side-Pane

```text
+------------------+----------------------------------+--------------------------+
| Slim Left Rail   | Primary Stage (Executive Chat)   | On-Demand Split Pane     |
| 232px (>=1200px) | max-w-[720px] centered column    | 440px default (360-52vw) |
| 56px (768-1199)  |                                  | Flush 1px left hairline  |
| Drawer (<768px)  | Header: Thread + Plugin Pills    | [Expand Full] [Close]    |
|                  |                                  |                          |
| • Executive Chat | Messages + Trace Pill            | Live Task / Member /     |
| • Workspace Hub  | Inline Level-1 GenUI / HITL Card | KB Source Inspector      |
| • Knowledge Hub  |                                  | (2-way synced w/ chat)   |
| • Marketplace    | Skill Starters (above composer)  |                          |
|   Recent Threads | Multimodal Composer              | (Closed until clicked)   |
| [TR|EN] [Theme]  |                                  |                          |
+------------------+----------------------------------+--------------------------+
```

- **Toggle Shortcuts:** `Cmd/Ctrl+\` toggles left rail; `Cmd/Ctrl+K` opens command palette (switch surface, theme, locale, quick skills); `Esc` closes right split pane.
- **0-Plugin Standalone Contrast:** When plugins are toggled off, disabled surfaces show a calm muted state in the rail (never broken 404s) and a subtle capability pill appears above the composer (*"Standalone Mode · No workspace plugins active — Enable in Marketplace"*).

### 4.2 The 4 Product Surfaces
1. **Executive Chat (Default Stage):** Centered `720px` thread, capability status pills in header, multimodal drag-drop/paste attachment tray, Skill starters directly above composer, auto-scrolling output with non-disruptive live trace pills.
2. **Workspace Hub (Unified Tasks + Team):** Opens full-bleed (`max-w-[1280px]` or fluid Kanban columns `280–300px`) from the left rail, or compact inside the right split pane. Two clean sub-tabs: **Tasks** (Kanban + List view with keyboard-accessible move menu) and **Team & Workload** (directory, roles, editable weekly capacity, live capacity bars, overdue counts). Full CRUD backed by pre-seeded relative-date demo data.
3. **Knowledge Hub (KB Inspector):** Two clean sub-tabs matching data separation: **Documents (`kb_documents`)** (upload dropzone, honest Workflow ingestion badge, chunk/source preview, soft-delete + undo) and **Memories (`kb_memories`)** (active/superseded/pending-conflict filter, inline conflict diff card, provenance, edit/soft-delete + undo).
4. **Plugin Marketplace:** Clean gallery of the 3 toggleable plugins (`Workspace Hub`, `Knowledge Hub`, `Web Research`) showing enabled switch, tool scope summary, permission tier, and graceful BYOK status (`"API key required"` when `Web Research` key is absent).

### 4.3 Interactive Microstate Matrix (Mandatory on Every Control)
Every button, rail row, card action, input, and toggle must explicitly define: **Default**, **Hover** (subtle surface/border shift), **Active/Pressed** (`scale` forbidden on layout-shifting containers; use tone/opacity), **Focus-Visible** (`2px` `--accent-primary` ring, `>=3:1` contrast, never bare `outline-none`), and **Disabled** (reduced contrast + `cursor-not-allowed`, non-interactive). Honor `prefers-reduced-motion: reduce`; **never use `transition: all`** (list explicit properties, `150–200ms ease`).

## 5. Inline Level-1 Static GenUI, Live Status & HITL Visual Grammar

- **Inline Card Constraints:** `max-width: 600px` inside chat column, auto-fit height (**zero nested scrollbars**), single job per card, `<= 4–5` data points & `<= 2` bottom actions on summary cards, `>= 44px` tap targets on mobile, clean `Open in Side Pane` action instead of multi-tab cards inside chat.
- **Live Semantic Activity Trace:** Displays human verbs + elapsed monospace duration (`Scanning team workload…`, `Searching Knowledge Hub… · 2.4s`). Auto-collapses on completion into one quiet pill (`✓ Worked for 2.4s · 3 steps`). Failed steps remain visible inline.
- **Skill Starters:** Visually distinguish **1-tap instant-run read-only Briefings** (subtle run glyph `↵`, e.g., *Morning Brief*) from **parameterized Skill templates** (populate editable slots in the composer without auto-sending, e.g., *Rebalance Team Workload…*).
- **Tiered HITL Card Geometry & Immutable Receipts:**
  - **Tier 0 (Read/Search):** Collapsed trace badge only.
  - **Tier 1 (Single Reversible Write):** Compact `40–44px` receipt bar with `--status-safe` dot, plain outcome (`"Task created · ENG-51"`), `[Undo]`, and `[Inspect]`. Clicking `[Undo]` transitions in place to muted receipt (`"Undone · Task removed"`).
  - **Tier 2 (Ambiguous / Batch / Multimodal / Conflict):** `--bg-surface` card, `1px` hairline, `3px` left `--status-warn` rail. Inline checkboxes + editable assignee/priority diffs + single primary CTA (`"Apply 2 Changes"`). After running, locks into an immutable settled receipt.
  - **Tier 3 (Irreversible / Cascading Blast Radius):** **Structurally distinct layout geometry** (not merely a red repaint of Tier 2) to break approval muscle memory: `3px` left `--status-danger` rail + subtle danger-tinted header band (`~6%` alpha), explicit named blast-radius list + irreversibility warning, safer alternative button (e.g., *Reassign & Archive*), **never auto-focus or pre-select Approve**, and permanent post-decision transcript receipt.

## 6. Deterministic `Overdue` & `Team Workload %` Contract

Both UI components and the `workspace_get_member_workload` agent tool **must** call pure shared helpers in `src/shared/` — never LLM-estimated percentages or static flags.

- **Overdue Rule:**
  - Fields on `tasks`: `due_date` (`YYYY-MM-DD`, nullable) and `status` (`backlog | todo | in_progress | in_review | done | cancelled`).
  - `isOverdue = due_date !== null && due_date < todayISO && status !== 'done' && status !== 'cancelled'` (`todayISO` uses UTC `YYYY-MM-DD` unless a workspace timezone is explicitly passed).
  - `daysOverdue = isOverdue ? diffDays(todayISO, due_date) : 0`.
  - Pre-seeded demo data uses **relative date offsets** from seed time (`today - 2d`, `today + 3d`) so demos stay realistic on any calendar date.
- **Team Workload % Formula:**
  - Fields: `users.weekly_capacity_hours` (default `40`, editable) and `tasks.estimated_hours` (default `4` when omitted).
  - `activeHours = SUM(estimated_hours WHERE assignee_id = user.id AND status NOT IN ('done', 'cancelled'))`.
  - `workloadPct = Math.round((activeHours / Math.max(1, weekly_capacity_hours)) * 100)`.
  - Visual Thresholds: `0–74%` Available (`--status-safe`), `75–99%` Near Capacity (`--status-neutral-bar`), `100–110%` Overloaded (`--status-warn`), `> 110%` Critically Overloaded (`--status-danger`).

## 7. TR / EN Localization Architecture (`Paraglide JS v3.5.1`)

- **Library:** `@inlang/paraglide-js@^3.5.1` with plain version-controlled catalogs `messages/en.json` and `messages/tr.json` (~4.8 kB gzip total for both locales + runtime; instant `0ms` switching, zero per-locale lazy-fetch complexity).
- **3 Mandatory Guardrails:**
  1. **Zero-Reload Switching:** Never call default `setLocale()` directly (triggers full reload and drops active `AIChatAgent` WebSockets). Wrap in a ~25-line `LocaleProvider` calling `await setLocale(next, { reload: false })`, updating `document.documentElement.lang = next`, and bumping React state.
  2. **Cookie-First Strategy (No `/tr/` URL Prefixes):** `strategy: ["cookie", "localStorage", "preferredLanguage", "baseLocale"]`. Preserves clean SPA URLs and Invariant #6 Static Assets routing (`not_found_handling: "single-page-application"`).
  3. **Offline Deterministic Build:** Install `@inlang/plugin-message-format` in `devDependencies` and point `project.inlang/settings.json` to `./node_modules/@inlang/plugin-message-format/dist/index.js` (NOT `cdn.jsdelivr.net`). Set `outputStructure: "locale-modules"` and disable `experimentalPerLocaleBuild`.
- **Full-Stack Worker / DO / Workflow Rule:** Hono REST routes may read the `PARAGLIDE_LOCALE` cookie, but **Durable Objects, WebSocket frames, alarms, and Cloudflare Workflows must never rely on `AsyncLocalStorage`**. Persist `locale` on session/workflow payloads and pass `{ locale }` explicitly to `m.key(args, { locale })`. Save HITL/workflow records in D1/DO as language-neutral `{ code, params }` so toggling TR ↔ EN re-renders history cleanly.
- **Bilingual LLM & Anti-RAG-Drift Policy (`notelore #653`):**
  - UI chrome, HITL cards, workflow labels, and HTTP errors → always active UI locale (`tr` / `en`).
  - LLM prose → default `Auto` (mirror user's message language TR/EN; fallback to active UI locale on short/ambiguous turns like `"ok"`, `"evet"`, `"1"`), plus optional explicit setting (`Auto | Always Türkçe | Always English`).
  - **Post-RAG Anchor:** Include the reply-language directive both in the stable system-prompt prefix AND as a short reminder **after** retrieved KB chunks and tool outputs so Turkish notes never hijack English queries (and vice versa).
- **Shared `Intl.*` Helpers (`src/shared/i18n/format.ts`):** Explicit `"tr-TR"` / `"en-US"` tags for `Intl.DateTimeFormat`, `Intl.NumberFormat` (`₺1.234,56`, `%62`, `DD.MM.YYYY`, 24h clock), `Intl.RelativeTimeFormat`, and `Intl.PluralRules` (Turkish uses `"1 görev"` / `"5 görev"`, never `"5 görevler"`; ordinals `"1."`, `"2."`). Frame Turkish placeholders in suffix-free form (`"Alıcı: {name}"`, `"{count} görev silinsin mi?"`). Avoid fixed-width buttons that clip long Turkish words.

## 8. Accessibility & Web Interface Guidelines Checklist

- WCAG AA contrast (`>= 4.5:1` text, `>= 3:1` borders/icons) verified in **both** Light and Dark modes.
- Icon-only buttons carry `aria-label`; decorative icons carry `aria-hidden="true"`; async toasts/status pills use `aria-live="polite"`.
- Semantic `<button>` / `<a>` / `<label>` elements (never clickable `<div>`/`<span>`); dialogs trap focus and restore it on close (`AlertDialog` for destructive confirmations).
- Kanban drag-and-drop always provides a keyboard/button status-move alternative.
- Long user text uses `truncate` / `line-clamp-*` / `break-words` with `min-w-0` on flex children; never block `onPaste`; never disable zoom (`user-scalable=no`).
- Large lists (`>50` items) virtualized; `font-variant-numeric: tabular-nums` on numeric comparisons; `<meta name="theme-color">` and `color-scheme` synced with active theme.

## 9. Ruled Out (Design & i18n)

| Rejected Option | Reason |
| :--- | :--- |
| **`DM Sans`** | Lacks OpenType `tnum` (tabular numerals cause numeric table/percentage jitter). |
| **`Plus Jakarta Sans`** | Open `fi` ligature dot-loss bug (`#42`) corrupts Turkish words (*profil*, *fiyat*) unless `liga` is disabled. |
| **`Satoshi` / `General Sans`** | Closed-source ITF Free Font License forbids subsetting/modification; Satoshi omits `600` weight. |
| **`i18next` / `react-i18next`** | 18–30 kB gzip runtime and 112× heavier TypeScript type-checking cost vs Paraglide v3. |
| **`typesafe-i18n`** | Effectively abandoned as of July 2026. |
| **URL `/tr/` / `/en/` prefixes** | Conflicts with Invariant #6 Static Assets SPA routing for zero SEO benefit. |
| **Permanent 3-column cockpit** | Wastes ~35% of laptop width during chat and cramps Kanban/KB views. |
| **Top segmented mode switcher** | Forces full-screen context switches; breaks side-by-side chat + inspection. |
| **Pure `#000000` / `#FFFFFF` & neon/terracotta clichés** | Halation, harsh contrast, and generic AI-slop tells (incl. `#D97757` terracotta and purple-cyan glows). |
| **Emojis as structural icons** | Font/OS dependent, cannot be tokenized consistently; use Phosphor vector SVGs. |
