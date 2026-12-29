# Plan: 012 — Scheduling Reliability, Stream Error Clarity & Client Refetch Coalescing

## 1. Objective & Explicit Non-Goals
- **Goal:** Eliminate one-shot (`once`) timezone-offset shifts (`local + "Z"`) by resolving `delayMinutes` and `localDateTime` deterministically on the server, add concise schema/prompt guidance (`read_only` default, interval/title alignment, exact `humanSchedule` reporting, Gemma 4 fallback schema resilience), distinguish post-tool stream interruptions (`STREAM_INTERRUPTED`) from tool failures (`TOOL_CALL_FAILED`), and coalesce duplicate client refetch waves during chat/schedule completions.
- **Non-Goals (Do Not Build):**
  - No D1 schema migrations (`0001`–`0005` untouched); canonical persisted `ScheduleSpec` stays `{ kind: "once", runAtIso: "<UTC ISO>" }`.
  - No changes to `AutomationsView`, `AutomationEditorDialog`, `SchedulePreviewCard`, `WorkspaceHubAgent`, `ScheduledJobWorkflow`, or `wrangler.jsonc`.
  - Do not disable the `@cf/google/gemma-4-26b-a4b-it` fallback model or lower `MIN_SCHEDULE_INTERVAL_MINUTES` (`15`).
  - Do not mutate `this.messages` to erase partial assistant text on `finishReason === "error"`.
  - Do not push to `origin/main` without explicit user approval.

## 2. Environment & Locked Decisions
- **OS / Shell:** Windows, PowerShell 5.1 (use `;`, never `&&`/`||`).
- **Stack:** Vite + `@cloudflare/vite-plugin`, React 19, Hono, D1, `@cloudflare/ai-chat@0.13.0`, `agents@0.37.1`, `ai@^7`, Zod v4, Biome (`noRestrictedImports`), Paraglide JS v3 (`messages/{en,tr}.json`), Vitest 5 (`@cloudflare/vitest-plugin@^1.13.0`), Playwright + `@axe-core/playwright`.
- **Originating Production Findings (2026-12-29 session `ws5c56f08a368a6ca911374977--thread-49f7c155`):**
  1. Primary `gemini-3.5-flash-lite` returned `503`; fallback Gemma 4 emitted invalid `{ kind: "one-shot", timestamp: "2026-12-29T14:54:58+03:00" }`; retry on Gemini converted it to `{ kind: "once", runAtIso: "2026-12-29T14:54:58Z" }` (3 hours late in `Europe/Istanbul`) and reported `14:54` instead of tool-returned `humanSchedule` (`17:54`).
  2. Post-approval synthesis stream ended with `finish_reason: "error"` after 11.8s even though `schedule_create` had succeeded in 161ms; `onStepEnd` misleadingly emitted `TOOL_CALL_FAILED`.
  3. Read-only briefing prompt got `accessMode: "read_write"` and title `"3 Dakikada Bir Yönetici Özeti"` despite `everyMinutes: 15`.
  4. `ExecutiveChatView` triggered two full 8-GET refetch waves per schedule approval (`seenScheduleCompletionsRef` + `onTurnEnd` -> 83 REST GETs in 4 turns against `RL_API: 60/60s`).

## 3. Ruled Out (Do Not Re-Propose)
- **Prompt-only warning against replacing `+03:00` with `Z`:** LLMs (especially fallback Gemma 4) still intermittently emit `Z` on local timestamps; deterministic server-side `delayMinutes`/`localDateTime` resolution prevents the bug structurally.
- **Auto-deleting partial assistant messages on `finishReason === "error"`:** Interfering with `@cloudflare/ai-chat` internal persistence risks breaking chat recovery/approval state; re-evaluate only if upstream stream drops become frequent and corrupt subsequent turns.
- **New D1 column/REST format for relative `once` schedules:** Existing `schedule_spec_json` and UI editor already work cleanly; re-evaluate only if users request saving relative drafts in the UI.
- **Disabling Gemma 4 fallback:** It kept turns alive during Gemini `503`; re-evaluate narrowing fallback scope only if schema `.describe()` hints fail to curb Gemma 4 tool errors.
- **Lowering `MIN_SCHEDULE_INTERVAL_MINUTES` below `15`:** Free Tier daily quotas (`24` scheduled runs) and AI Gateway rate limits would burn too quickly; re-evaluate on a paid quota tier.

## 4. Strict File Scope
- **Create:**
  - `docs/plans/active/012-scheduling-reliability-and-client-refetch.md` *(move verbatim to `docs/plans/archive/` at completion)*
  - `src/client/lib/refresh-coalescer.ts`
  - `tests/unit/refresh-coalescer.test.ts`
- **Modify:**
  - `src/shared/types.ts`
  - `src/shared/schemas.ts`
  - `src/shared/scheduling.ts`
  - `src/shared/scheduling.test.ts`
  - `src/worker/agent/hitl-policy.ts`
  - `src/worker/agent/hitl-policy.test.ts`
  - `src/worker/agent/tools/schedule-tools.ts`
  - `src/worker/agent/prompts.ts`
  - `src/worker/agent/prompts.test.ts`
  - `src/worker/agent/executive-chat-agent.ts`
  - `tests/worker/scheduling-and-inbox.worker.test.ts`
  - `src/client/App.tsx`
  - `src/client/features/chat/ExecutiveChatView.tsx`
  - `messages/en.json`
  - `messages/tr.json`
  - `docs/NOW.md` *(at completion)*
- **Do Not Touch:**
  - `migrations/*`, `wrangler.jsonc`, `src/client/features/automations/*`, `src/client/features/chat/cards/SchedulePreviewCard.tsx`, `src/worker/agent/workspace-hub-agent.ts`, `src/worker/workflows/*`, `worker-configuration.d.ts`, `src/client/paraglide/*`.

## 5. Exact Contracts, Schemas & Symbols
### WP1 (`fix(scheduling)`)
- `src/shared/types.ts`:
  - `export type ToolOnceScheduleSpec = { kind: "once"; delayMinutes?: number; localDateTime?: string; runAtIso?: string } & ScheduleBounds;`
  - `export type ToolScheduleSpec = ToolOnceScheduleSpec | Exclude<ScheduleSpec, { kind: "once" }>;`
  - Keep `ScheduleSpec` unchanged.
- `src/shared/schemas.ts`:
  - Concise `.describe(...)` on `ScheduleAccessModeSchema`: `"Use 'read_only' for briefings, summaries, monitoring, or alerts; use 'read_write' ONLY when the automation must create or modify workspace tasks, members, or memories."`
  - `export const LocalDateTimeSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/);`
  - `export const ToolScheduleSpecSchema = z.discriminatedUnion("kind", [...])`:
    - `once`: flat object with `kind`, optional `delayMinutes` (`int`, `1..43_200`), optional `localDateTime` (`LocalDateTimeSchema`), optional `runAtIso` (`z.iso.datetime({ offset: true })`), `...ScheduleBoundsShape`, `.refine(...)` requiring at least one of the three fields.
    - `interval` (`min 15`, `.describe()`), `daily`, `weekly`, `monthly`, `cron` matching `ScheduleSpecSchema` validation with concise `.describe()` hints.
  - Keep `ScheduleSpecSchema` unchanged.
- `src/shared/scheduling.ts`:
  - `export function resolveZonedLocalDateTimeToIso(localDateTime: string, timeZone: string): string | null` — rejects invalid TZ, malformed format, and invalid calendar dates (e.g. `2026-02-30`), resolves via `resolveZonedWallTime(..., timeZone) + second * MS_PER_SECOND`, returns UTC ISO string.
  - `export function resolveToolScheduleSpec(spec: ToolScheduleSpec, timeZone: string, now?: Date): ScheduleSpec | null` — non-`once` returns as-is; `once` priority: `delayMinutes` -> `localDateTime` -> `runAtIso`; preserves `endsAtIso` / `maxRuns`; returns `null` on invalid input.
- `src/worker/agent/hitl-policy.ts`:
  - Parse `schedule` with `ToolScheduleSpecSchema` and normalize with `resolveToolScheduleSpec(parsed.data, effectiveTz, new Date())` in both `schedule_create` and `schedule_manage` (`update`). Use canonical `ScheduleSpec` for `describeScheduleHuman`, `computeUpcomingRuns`, and `preview.schedule`.
- `src/worker/agent/tools/schedule-tools.ts`:
  - Use `ToolScheduleSpecSchema` in `schedule_create` and `SchedulePatchToolSchema`.
  - Update `schedule_create` description listing exact `kind` values, preferring `delayMinutes`/`localDateTime`, `read_only` default, and reporting returned `humanSchedule`.
  - Normalize in `schedule_create.execute` and `schedule_manage.execute` (`update` looks up existing job's `timezone` when `patch.timezone` is absent; returns `not_found` if job missing; returns `{ ok: false, error: "INVALID_SCHEDULE", ... }` if normalization fails).
- `src/worker/agent/prompts.ts`:
  - Update scheduling bullet in `buildSystemPrompt` to prefer `delayMinutes` or `localDateTime`, default `accessMode` to `"read_only"` for briefings/summaries/alerts, keep titles consistent with the actual interval (min `15` min), and always report the tool-returned `humanSchedule` verbatim after approval/execution.

### WP2 (`fix(chat)`)
- `src/client/lib/refresh-coalescer.ts`:
  - `export function createCoalescedAsyncTask(task: () => Promise<void>, cooldownMs = 2000, nowFn: () => number = () => Date.now())` -> `{ run: (opts?: { force?: boolean }) => Promise<void>; reset: () => void; getLastCompletedAt: () => number }`.
  - Deduplicates concurrent in-flight promises, skips non-forced calls within `cooldownMs` of last success, clears in-flight on error without updating `lastCompletedAt`.
- `src/shared/types.ts`:
  - Add `"STREAM_INTERRUPTED"` to `ChatLimitNotice["code"]`.
- `src/worker/agent/prompts.ts`:
  - `export function resolveStepErrorNoticeCode(toolCallCount: number): "TOOL_CALL_FAILED" | "STREAM_INTERRUPTED"` (`toolCallCount > 0 ? "TOOL_CALL_FAILED" : "STREAM_INTERRUPTED"`).
- `src/worker/agent/executive-chat-agent.ts`:
  - In `onStepEnd` (`event.finishReason === "error"`), emit `{ code: resolveStepErrorNoticeCode(event.toolCalls.length) }`.
- `messages/en.json` & `messages/tr.json`:
  - Add `chat_limit_stream_interrupted` (`585/585` parity).
- `src/client/App.tsx`:
  - Memoized `handleChatSchedulingRefresh` (`2000ms` coalesced `markLocalSchedulingMutation()` + `refreshScheduling()`) and `handleChatRefreshData` (`2000ms` coalesced `markLocalSchedulingMutation()` + `refreshWorkspace()`, `refreshKb()`, `refreshSession()`, plus `refreshScheduling()` only if scheduling hasn't completed within `2000ms`). Reset both coalescers inside `handleResetSession`.
  - Preserve `hasNewInboxItem` bypass in `handleHubRevisionChange`.
- `src/client/features/chat/ExecutiveChatView.tsx`:
  - Optional `onRefreshScheduling?: () => Promise<void>` prop used by `seenScheduleCompletionsRef` `useEffect`.
  - Handle `"STREAM_INTERRUPTED"` in `parseChatLimitNotice`, `limitNoticeText`, `dispatchText`, and `Composer` `onChange`.

## 6. Atomic Commit Sequence
- [x] **Commit 1:** `fix(scheduling): resolve one-shot delayMinutes and localDateTime server-side` *(committed as `22fb228`; pre-existing cookie tamper flake fixed separately in `6be0cff`)*
  - Files: `src/shared/types.ts`, `src/shared/schemas.ts`, `src/shared/scheduling.ts`, `src/shared/scheduling.test.ts`, `src/worker/agent/hitl-policy.ts`, `src/worker/agent/hitl-policy.test.ts`, `src/worker/agent/tools/schedule-tools.ts`, `src/worker/agent/prompts.ts`, `src/worker/agent/prompts.test.ts`, `tests/worker/scheduling-and-inbox.worker.test.ts`
  - Proof: `npm run verify:fast` + Blind Reviewer 1 `PASS`
- [x] **Commit 2:** `fix(chat): distinguish STREAM_INTERRUPTED notice and coalesce chat refresh waves` *(committed as `f35521b`; Blind Reviewer fix pass resolved trailing `force` rerun, sync-throw `inFlight` guard, and fire-and-forget `.catch()`)*
  - Files: `src/client/lib/refresh-coalescer.ts`, `tests/unit/refresh-coalescer.test.ts`, `src/shared/types.ts`, `src/worker/agent/prompts.ts`, `src/worker/agent/prompts.test.ts`, `src/worker/agent/executive-chat-agent.ts`, `messages/en.json`, `messages/tr.json`, `src/client/App.tsx`, `src/client/features/chat/ExecutiveChatView.tsx`
  - Proof: `npm run verify:fast && npm run build` + local Playwright E2E (journeys `1,2,3,4,6,7,8`, temp `.dev.vars` removed) + Final Blind Reviewer `PASS`
- [x] **Commit 3:** `docs(plan): archive plan 012 and update NOW.md`
  - Files: `docs/plans/archive/012-scheduling-reliability-and-client-refetch.md`, `docs/NOW.md`
  - Proof: `git status --short` clean, `docs/NOW.md` `< 60 lines / < 5 KB`. *(No push without user approval.)*

## 7. Pitfalls & Platform Guardrails
- `src/shared/` must remain pure TS (Biome `noRestrictedImports`).
- Do not break `prompts.test.ts` prefix-cache byte-identity invariant.
- Keep `messages/en.json` and `messages/tr.json` at exact 1:1 key parity and run `npm run i18n:compile` (included in `typecheck`).
- Local Playwright E2E requires a temporary `.dev.vars` (`ENVIRONMENT=local`) because `wrangler.jsonc` sets `ENVIRONMENT=production`; always delete `.dev.vars` in a `finally` block. Journey `5` requires remote Vectorize and runs post-deploy only.
- Pre-existing 1-in-64 base64url padding flake in `session.test.ts` / `isolation-and-limits.worker.test.ts` is outside Plan 012 scope.

## 8. Orchestration & Verification Checkpoints
- **WP1:** Implementer subagent -> `npm run verify:fast` -> Read-Only Blind Reviewer 1 (`PASS` required; loop Fix Implementer -> Re-Review on `BLOCKED`) -> Commit 1.
- **WP2:** Implementer subagent -> `npm run verify:fast` + `npm run build` + local Playwright E2E -> Read-Only Final Blind Reviewer (`PASS` required; loop Fix Implementer -> Re-Review on `BLOCKED`) -> Commit 2.
- **Closeout:** Archive plan verbatim -> update `docs/NOW.md` -> Commit 3 -> report in Turkish (do NOT push).
