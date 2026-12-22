# Plan 010: Risk-Aware Bulk HITL Approvals, Batch Workspace Tools & Agent Reliability

## 1. Objective & Explicit Non-Goals
- **Goal:** Eliminate HITL approval fatigue, parallel tool-call failures (`MALFORMED_FUNCTION_CALL`), silent error traces, and member-status chart grounding mismatches observed in live production sessions, while preserving all 16 Engineering Invariants. Specifically:
  1. **Risk-Aware Bulk HITL Approval Bar (Client UI):** When an assistant message has `>= 2` pending (`waiting-approval`) HITL tool calls, render a risk-tiered `BulkApprovalBar` above those cards so users can approve/decline in bulk without clicking 4–6 individual cards — strictly separating Tier-2 reversible batch plans from Tier-3 destructive/high-impact actions (with Unified Aggregate Impact Summary + explicit confirmation checkbox when Tier-3 blast radius > 0 or irreversible).
  2. **Batch Workspace Tool Schemas & Honest Capacity Awareness (Worker):**
     - Add atomic `createUsersBulk` (`src/worker/workspace/service.ts`) + `workspace_bulk_create_members` tool (`Tier 2` HITL) so creating 2+ members runs in a single call instead of fanning out 10–20 parallel `workspace_manage_member` calls that trigger Gemini `MALFORMED_FUNCTION_CALL`.
     - Extend `workspace_bulk_update_tasks` to support **per-task heterogeneous patches** (`updates: Array<{ taskId, status?, priority?, assigneeId? }>`) alongside backward-compatible uniform `taskIds[]` updates, so distributing tasks across multiple statuses produces **1 tool call and 1 `PlanPreviewCard`** instead of 4 separate HITL cards.
     - Surface real workspace limits (`MAX_WORKSPACE_USERS = 15`, `MAX_WORKSPACE_TASKS = 50`) in tool descriptions and system prompt so the model never hallucinates fake concurrency limits.
  3. **Deterministic Member Status Summary (`workspace_search`):** Add an indexed `GROUP BY status` count (`getMemberStatusSummary`) to `workspace_search` (`memberSummary: { totalUsers, activeUsers, archivedUsers, deletedUsers, remainingUserCapacity }`) so status pie/donut charts ground on exact D1 counts rather than guessing archived totals from chat history.
  4. **Zero Tier-1 Synthetic Approval Bloat & Actionable Error Observability:**
     - Return `decision: "not-applicable"` (retaining `tier: 1`) for Tier-1 auto-executed reversible writes in `evaluateToolHitlPolicy` so AI SDK v7 stops persisting redundant `tool_approval_request` + `tool_approval_response` pairs into DO SQLite & LLM context and never strands Tier-1 calls in `"approved but did not run"` on aborted streams.
     - Record concrete error details (`rawFinishReason`, error message, step number) on Langfuse error spans in `ExecutiveChatAgent` (`onStepFinish` when `finishReason === "error"` and `onError`) and emit a non-locking localized `TOOL_CALL_FAILED` `data-limit` notice so users get clear feedback instead of silent failure.
- **Explicit Non-Goals (Out of Scope for Plan 010):**
  - No D1 SQL migrations (`idx_users_ws_status ON users(workspace_id, status)` from `0004_workspace_isolation.sql` already covers `getMemberStatusSummary`).
  - No `workspace_bulk_remove_members` tool (member removal remains Tier-3 per-member with blast-radius preview; bulk UX for multiple Tier-3 removals is handled safely via `BulkApprovalBar`'s Unified Aggregate Impact Summary).
  - No `experimental_toolApprovalSecret` wiring (see Section 3 — Ruled Out).
  - No inline edit-in-place form inside HITL cards or 30-day adaptive autonomy ladder (over-engineering for v1 demo).
  - No changes to Vectorize indexes, embeddings, R2 storage, rate-limit thresholds, or `wrangler.jsonc`.
  - No new npm dependencies.

## 2. Environment & Locked Decisions
- **Runtime & Stack:** Cloudflare Workers + Durable Objects (`ExecutiveChatAgent` extending `AIChatAgent` from `@cloudflare/ai-chat@0.13.0`, `agents@0.37.1`), D1 SQLite, Vercel AI SDK v7 (`ai@^7.1.15`, `@ai-sdk/google`), React 19, Zod v4, Paraglide JS v3 (`messages/en.json`, `messages/tr.json`), Vitest 5 + `@cloudflare/vitest-plugin`, Biome.
- **Multi-Approval Continuation Mechanics (Verified in `@cloudflare/ai-chat@0.13.0` + `agents@0.37.1`):**
  - `AIChatAgent.hasPendingInteraction()` inspects every part of the stored assistant message for `approval-requested` before scheduling continuation.
  - Calling `addToolApprovalResponse({ id, approved })` sequentially for each pending `approvalId` in a message resolves all pending approvals and triggers **exactly one** server continuation turn without consuming daily chat quota or `RL_CHAT_WS` burst limits (`isFreshUserTurn` is `false` on continuations).
- **Risk-Tiered Bulk Approval UX Rules (`src/client/features/chat/cards/BulkApprovalBar.tsx`):**
  - Only renders when a message has `>= 2` pending (`state === "waiting-approval"`) HITL parts within a tier group (Tier 2 and Tier 3 are **never** merged into one shared approve button).
  - **Tier-2 Group (`>= 2` pending Tier-2 approvals):**
    - Amber left accent (`var(--hitl-tier2-rail)`), count badge, **"Approve all ({count})"** (`variant="primary"`) and **"Decline all"** (`variant="secondary"`).
  - **Tier-3 Group (`>= 2` pending Tier-3 approvals):**
    - Crimson left accent (`var(--hitl-tier3-rail)`), soft danger header band (`var(--status-danger-soft)`), **Unified Aggregate Impact Summary** computed from each pending part's `payload.preview` + `rawInput`:
      - Total targets (`count`), `totalActiveTasks`, `totalEstimatedHours`, `totalOverdueP0`, `totalDocChunks`, and `hasIrreversible` (`mode === "hard_delete"` or `toolName === "kb_delete_item"`).
    - **Friction Scaling:**
      - If `totalActiveTasks === 0 && totalOverdueP0 === 0 && !hasIrreversible` (e.g., archiving empty/newly-added members): enables **"Confirm all ({count})"** (`variant="danger"`, never `autoFocus`) + **"Decline all"** (`variant="secondary"`).
      - Otherwise (non-zero open tasks, overdue P0s, document deletions, or `hard_delete`): requires ticking an explicit unchecked confirmation checkbox (`"I reviewed the combined impact of all {count} high-impact actions"`) before enabling **"Confirm all ({count})"**.
  - Individual cards remain independently actionable; when a user approves/declines individual items, the bar recalculates remaining pending IDs and unmounts automatically once `< 2` remain in that tier group.
  - Double-submit guard: clicking bulk approve/decline sets local `submitting` state and disables both buttons until `pendingIds` change or settle.
- **Gemini-Safe Tool Schemas (`src/worker/agent/tools/workspace-tools.ts`):**
  - **Avoid top-level `z.union` / `anyOf`:** `workspace_bulk_update_tasks` uses a single flat `z.object` with optional `taskIds` + uniform fields (`status`, `priority`, `assigneeId`) AND optional `updates: z.array(z.object({ taskId, status?, priority?, assigneeId? })).min(1).max(50)`, validated via `.refine(...)` so either `updates` is provided OR `taskIds` + at least one patch field is provided (never both empty).
  - **`workspace_bulk_create_members`:** Accepts `{ members: z.array(MemberSchema).min(1).max(15) }`. Tool description explicitly cites `MAX_WORKSPACE_USERS` (`15` active members total) and directs the model to prefer this tool when creating `2+` members.
  - **Total Operational Tools:** `workspace-hub` goes from `8` → `9` tools (`14` total across all 3 plugins; `15` with `render_ui`) — well within Gemini's optimal 10–20 active tool budget.
- **Atomic Bulk User Creation (`src/worker/workspace/service.ts`):**
  - `createUsersBulk(db, items, now, workspaceId)`:
    - Normalizes emails (`trim().toLowerCase()`), rejects in-batch duplicates (`email_already_exists`), checks existing workspace emails in a single `WHERE workspace_id = ? AND lower(email) IN (...)` query, checks `currentActive + items.length > MAX_WORKSPACE_USERS` (`WORKSPACE_USER_LIMIT_REACHED`), and inserts all users + `audit_actions` rows atomically in a single `db.batch(stmts)`.
- **Deterministic Member Status Summary (`src/worker/workspace/service.ts`):**
  - `getMemberStatusSummary(db, workspaceId)` queries:
    ```sql
    SELECT status, COUNT(*) AS count
    FROM users
    WHERE workspace_id = ?
    GROUP BY status
    ```
    using `idx_users_ws_status`, returning `WorkspaceMemberSummary`:
    `{ totalUsers, activeUsers, archivedUsers, deletedUsers, maxActiveUsers: MAX_WORKSPACE_USERS, remainingUserCapacity: Math.max(0, MAX_WORKSPACE_USERS - activeUsers) }`.
  - Returned on `workspace_search` as `memberSummary` (existing `users` array stays active-only so all existing callers and REST routes stay 100% backward-compatible).
- **Tier-1 HITL Decision (`src/worker/agent/hitl-policy.ts`):**
  - Tier 0 (reads): `{ tier: 0, decision: "not-applicable" }`.
  - Tier 1 (single reversible writes — `workspace_upsert_task`, `workspace_manage_member` create/update, `kb_save_memory`, `kb_ingest_attachment`, `kb_delete_item` memory): `{ tier: 1, decision: "not-applicable" }`.
  - Tier 2 (batch/plan — `workspace_bulk_reassign`, `workspace_bulk_update_tasks`, `workspace_bulk_create_tasks`, `workspace_bulk_create_members`, unknown tools): `{ tier: 2, decision: "user-approval", reason }`.
  - Tier 3 (destructive — `workspace_manage_member` remove, `kb_delete_item` document): `{ tier: 3, decision: "user-approval", reason }`.
  - `UndoReceiptBar` in `MessageList.tsx` relies solely on `state === "complete"` and `rawOutput.auditId`, so Tier-1 undo UX is completely unaffected while LLM prompt bloat and orphaned synthetic approval entries are eliminated.
- **Error Observability & User Notice (`src/worker/agent/executive-chat-agent.ts`):**
  - Keep `maxRetries: 0` on `streamText` to avoid duplicating non-idempotent side effects mid-stream (and because `MALFORMED_FUNCTION_CALL` is a 200 OK finish reason, not an HTTP retryable failure).
  - Add `onStepFinish` handler: when `event.finishReason === "error"`, record a dedicated Langfuse span (`agent.step_finish_error`) with `SpanStatusCode.ERROR`, explicit `statusMessage` containing `rawFinishReason`, `stepNumber`, and `toolCallCount`, flush via `telemetry.flush(ctx)`, and emit transient `data-limit` `{ code: "TOOL_CALL_FAILED" }`.
  - Enhance `onError`: record a Langfuse span (`agent.stream_error`) with `SpanStatusCode.ERROR` and sanitized `error.name + error.message` (truncated to 300 chars) before `telemetry.flush(ctx)`, and emit `TOOL_CALL_FAILED` for non-capacity errors if not already emitted.
  - On the client (`ExecutiveChatView.tsx`), `TOOL_CALL_FAILED` displays as a clear, **non-locking** warning banner (`limitLocked` stays `false`) that auto-clears on the user's next send or edit.

## 3. Ruled Out (Do Not Re-Propose)
- **Enabling `experimental_toolApprovalSecret` on `streamText`:** Verified in `node_modules/agents/dist/chat-host-BJdLMOF4.js` that `chat-host` does not reference `approval.signature` during `toolApprovalUpdate`, and `AIChatAgent` already holds `this.messages` authoritatively in DO SQLite (clients only transmit `{ toolCallId, approved, approvalId }` to transition existing DO-stored `approval-requested` parts, never arbitrary history payloads). Enabling it would risk `InvalidToolApprovalSignatureError` on replay or secret rotation with zero security gain.
- **Blind single-click "Approve All" mixing Tier 2 and Tier 3 (or bypassing Tier-3 blast radius):** Anti-pattern that amplifies automation bias / rubber-stamping; Tier-2 and Tier-3 queues must stay visually and functionally separated, with explicit impact aggregation + checkbox friction for high-impact Tier-3 batches.
- **Changing `listUsers()` to return archived/deleted members:** Would break Workspace Hub UI team roster, workload denominator, assignee pickers, and existing `GET /api/workspace/users` contract. Use a dedicated `getMemberStatusSummary()` alongside `listUsers()`.
- **Using top-level `z.union` / `z.discriminatedUnion` on `workspace_bulk_update_tasks`:** Gemini function calling schemas handle flat `type: "object"` with optional fields far more reliably than top-level `anyOf`/`oneOf`.
- **Adding a D1 migration:** Unnecessary because `idx_users_ws_status` already indexes `(workspace_id, status)` in `migrations/0004_workspace_isolation.sql`.

## 4. Strict File Scope
- **Create:**
  - `src/client/features/chat/cards/BulkApprovalBar.tsx`
  - `tests/unit/bulk-approval-bar.test.ts` (or extend `tests/unit/message-list.test.ts` — keep dedicated pure-render & helper unit tests in `tests/unit/message-list.test.ts` and `src/worker/agent/tools/workspace-tools.test.ts` to match existing repo test organization; **no orphan test files** if `tests/unit/message-list.test.ts` covers it cleanly — prefer adding focused `describe` blocks in `tests/unit/message-list.test.ts` and only creating `BulkApprovalBar.tsx`)
- **Modify:**
  - `src/shared/types.ts` (add `WorkspaceMemberSummary`, `BulkTaskUpdateItem`, and `"TOOL_CALL_FAILED"` to `ChatLimitNotice["code"]`)
  - `src/worker/workspace/service.ts` (add `createUsersBulk`, `getMemberStatusSummary`, and `updateTasksBulk` helper for per-task/uniform batch updates)
  - `src/worker/agent/tools/workspace-tools.ts` (add `workspace_bulk_create_members`, extend `workspace_bulk_update_tasks` with `updates[]`, attach `memberSummary` to `workspace_search`, document `MAX_WORKSPACE_USERS` / `MAX_WORKSPACE_TASKS` in tool descriptions)
  - `src/plugins/workspace-hub/index.ts` (register `{ name: "workspace_bulk_create_members", riskTier: 2 }` in `toolScopes`)
  - `src/worker/agent/hitl-policy.ts` (Tier-1 → `decision: "not-applicable"`, add `workspace_bulk_create_members` Tier-2 preview, extend `workspace_bulk_update_tasks` Tier-2 preview for `updates[]`)
  - `src/worker/agent/prompts.ts` (document `workspace_bulk_create_members`, `workspace_bulk_update_tasks` per-task updates, `workspace_search.memberSummary`, and real workspace caps `15` users / `50` tasks)
  - `src/worker/agent/executive-chat-agent.ts` (structured Langfuse error spans on `onStepFinish` `finishReason === "error"` and `onError`; emit non-locking `TOOL_CALL_FAILED` notice)
  - `src/client/features/chat/ExecutiveChatView.tsx` (add `handleApproveToolsBatch`, parse & render non-locking `TOOL_CALL_FAILED` notice)
  - `src/client/features/chat/MessageList.tsx` (collect pending Tier-2 & Tier-3 approvals per message, render `BulkApprovalBar` above pending groups when `>= 2`, render `workspace_bulk_create_members` in `PlanPreviewCard` + `UndoReceiptBar`)
  - `src/client/features/chat/cards/PlanPreviewCard.tsx` (render `workspace_bulk_create_members` member list preview + per-task `updates[]` row diffs for `workspace_bulk_update_tasks`)
  - `src/client/features/chat/ActivityTracePill.tsx` (add `workspace_bulk_create_members` trace label)
  - `messages/en.json` & `messages/tr.json` (matching TR/EN keys for bulk approval bar, Tier-3 aggregate summary & confirmation checkbox, bulk member creation, and `TOOL_CALL_FAILED` notice; compile via `npm run i18n:compile`)
  - Tests:
    - `src/worker/agent/hitl-policy.test.ts`
    - `src/worker/agent/prompts.test.ts`
    - `src/worker/agent/tools/workspace-tools.test.ts`
    - `tests/unit/message-list.test.ts`
    - `tests/worker/agent-hitl.worker.test.ts` (update expected tool count `13` → `14` and disabled count `8` → `9`, add worker integration tests for `workspace_bulk_create_members`, heterogeneous `workspace_bulk_update_tasks`, and `workspace_search.memberSummary`)
- **Reference Only (Do Not Edit):**
  - `migrations/0004_workspace_isolation.sql`
  - `src/worker/observability/langfuse.ts`
  - `src/client/features/chat/cards/DestructiveImpactCard.tsx`
  - `docs/INVARIANTS.md`, `docs/DESIGN.md`
- **Do Not Touch:**
  - `wrangler.jsonc`, `package.json`, `.github/workflows/**`, `src/worker/security/**`, `src/worker/kb/**`

## 5. Exact Contracts, Schemas & Symbols

### 5.1 Shared Types (`src/shared/types.ts`)
```ts
export interface WorkspaceMemberSummary {
	totalUsers: number;
	activeUsers: number;
	archivedUsers: number;
	deletedUsers: number;
	maxActiveUsers: number;
	remainingUserCapacity: number;
}

export interface BulkTaskUpdateItem {
	taskId: string;
	status?: TaskStatus;
	priority?: TaskPriority;
	assigneeId?: string | null;
}
```
Update `ChatLimitNotice["code"]`:
```ts
export interface ChatLimitNotice {
	code:
		| "RATE_LIMITED"
		| "DAILY_CHAT_QUOTA_EXCEEDED"
		| "DEMO_CAPACITY_REACHED"
		| "MESSAGE_TOO_LONG"
		| "TOO_MANY_ATTACHMENTS"
		| "TOOL_CALL_FAILED";
	retryAfterSec?: number;
	resetAt?: string;
	used?: number;
	limit?: number;
}
```

### 5.2 Workspace Service (`src/worker/workspace/service.ts`)
```ts
export async function getMemberStatusSummary(
	db: D1Database,
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<WorkspaceMemberSummary>;

export async function createUsersBulk(
	db: D1Database,
	items: ReadonlyArray<z.infer<typeof CreateUserInputSchema>>,
	now: Date = new Date(),
	workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<{ createdCount: number; users: User[]; auditIds: string[] }>;
```
- `getMemberStatusSummary`: runs `SELECT status, COUNT(*) AS count FROM users WHERE workspace_id = ? GROUP BY status`, sums `activeUsers`, `archivedUsers`, `deletedUsers`, sets `totalUsers = activeUsers + archivedUsers + deletedUsers`, `maxActiveUsers = MAX_WORKSPACE_USERS`, `remainingUserCapacity = Math.max(0, MAX_WORKSPACE_USERS - activeUsers)`.
- `createUsersBulk`:
  1. Empty array → returns `{ createdCount: 0, users: [], auditIds: [] }`.
  2. Checks `currentActive + items.length > MAX_WORKSPACE_USERS` → throws `WorkspaceServiceError(409, "WORKSPACE_USER_LIMIT_REACHED")`.
  3. Checks in-batch case-insensitive duplicate emails → throws `WorkspaceServiceError(409, "email_already_exists")`.
  4. Checks existing workspace emails via `SELECT lower(email) AS email FROM users WHERE workspace_id = ? AND lower(email) IN (...) LIMIT 1` → throws `WorkspaceServiceError(409, "email_already_exists")`.
  5. Builds `INSERT INTO users` + `INSERT INTO audit_actions` statements and executes a single atomic `await db.batch(stmts)`.

### 5.3 Workspace Tools (`src/worker/agent/tools/workspace-tools.ts`)
- **`workspace_search`:** Calls `listTasks`, `listUsers`, and `getMemberStatusSummary` in `Promise.all(...)`, returning `{ tasks: tasks.slice(0, 25), users, summary, memberSummary, languageAnchor: anchor() }`.
- **`workspace_bulk_create_members`:**
  - `inputSchema`:
    ```ts
    z.object({
    	members: z
    		.array(
    			z.object({
    				name: z.string().min(1).max(120),
    				email: z.email(),
    				role: z.string().min(1).max(120),
    				department: z.string().min(1).max(120),
    				weeklyCapacityHours: z.number().finite().positive().max(168).optional(),
    			}),
    		)
    		.min(1)
    		.max(MAX_WORKSPACE_USERS),
    })
    ```
  - Description: `"Create multiple team members in a single atomic batch call (workspace cap: 15 active members total). Requires Tier-2 user approval before running. Prefer this over calling workspace_manage_member repeatedly when adding 2 or more members."`
  - `execute`: runs inside `enqueueWrite`, normalizes `weeklyCapacityHours ?? 40`, calls `createUsersBulk`, returns `{ ...res, undoScope: "workspace" as const, languageAnchor: anchor() }`.
- **`workspace_bulk_update_tasks`:**
  - Flat Gemini-safe `inputSchema`:
    ```ts
    z.object({
    	taskIds: z.array(z.string().min(1)).min(1).max(50).optional(),
    	status: TaskStatusSchema.optional(),
    	priority: TaskPrioritySchema.optional(),
    	assigneeId: z.string().min(1).nullable().optional(),
    	updates: z
    		.array(
    			z
    				.object({
    					taskId: z.string().min(1),
    					status: TaskStatusSchema.optional(),
    					priority: TaskPrioritySchema.optional(),
    					assigneeId: z.string().min(1).nullable().optional(),
    				})
    				.refine(
    					(u) => u.status !== undefined || u.priority !== undefined || u.assigneeId !== undefined,
    					{ message: "Each update item requires at least one of status, priority, or assigneeId" },
    				),
    		)
    		.min(1)
    		.max(50)
    		.optional(),
    }).refine(
    	(v) =>
    		(v.updates !== undefined && v.updates.length > 0) ||
    		(v.taskIds !== undefined &&
    			v.taskIds.length > 0 &&
    			(v.status !== undefined || v.priority !== undefined || v.assigneeId !== undefined)),
    	{ message: "Provide either updates[] or taskIds[] with at least one field (status, priority, assigneeId)" },
    )
    ```
  - `execute`: if `updates` is provided, iterates each `{ taskId, status, priority, assigneeId }` calling `updateTask` serially inside `enqueueWrite`; otherwise runs existing uniform `taskIds` loop. Returns `{ updatedCount, tasks, auditIds, patch, undoScope: "workspace" as const, languageAnchor: anchor() }`.

### 5.4 HITL Policy (`src/worker/agent/hitl-policy.ts`)
- Tier-1 cases (`workspace_upsert_task`, `kb_save_memory`, `kb_ingest_attachment`, `workspace_manage_member` when `action !== "remove"`, `kb_delete_item` when `itemType === "memory"`): return `{ tier: 1, decision: "not-applicable" }`.
- New `case "workspace_bulk_create_members"`: returns `{ tier: 2, decision: "user-approval", reason: { tier: 2, code: "hitl_bulk_create_members_plan", params: { count: members.length }, preview: { members } } }`.
- Updated `case "workspace_bulk_update_tasks"`: handles both `updates[]` (setting `params.count = updates.length`, `params.heterogeneous = true`, `preview: { updates }`) and legacy `taskIds[]` uniform format.

### 5.5 Error Observability (`src/worker/agent/executive-chat-agent.ts`)
- Import `SpanStatusCode` from `@opentelemetry/api`.
- Helper `recordTelemetryError(telemetry, name, message, attrs)`:
  ```ts
  function recordTelemetryError(
  	telemetry: ReturnType<typeof createWorkerTelemetry>,
  	name: string,
  	message: string,
  	attrs: Record<string, string | number | boolean>,
  ): void {
  	const span = telemetry.startSpan(name, attrs);
  	if (!span) return;
  	span.setStatus({ code: SpanStatusCode.ERROR, message: message.slice(0, 300) });
  	span.end();
  }
  ```
- In `streamText`:
  - `onStepFinish`: if `event.finishReason === "error"`, call `recordTelemetryError(telemetry, "agent.step_finish_error", \`Model step finished with error (\${String(event.rawFinishReason ?? "unknown")})\`, { finishReason: event.finishReason, rawFinishReason: String(event.rawFinishReason ?? "unknown"), stepNumber: event.stepNumber, toolCallCount: event.toolCalls.length })`, emit `emitLimit({ code: "TOOL_CALL_FAILED" })`, and `void telemetry.flush(ctx)`.
  - `onError`: call `recordTelemetryError(telemetry, "agent.stream_error", errorMessage, { capacityError: isUpstreamCapacityError(error) })`, flush telemetry, emit `DEMO_CAPACITY_REACHED` if 429/capacity else `TOOL_CALL_FAILED`.

### 5.6 Bulk Approval Bar & Cards (`src/client/features/chat/`)
- **`BulkApprovalBar.tsx`:**
  ```ts
  export interface PendingApprovalItem {
  	approvalId: string;
  	toolCallId: string;
  	toolName: string;
  	tier: 2 | 3;
  	payload: HitlApprovalPayload | null;
  	rawInput: Record<string, unknown>;
  }

  export interface BulkApprovalBarProps {
  	tier: 2 | 3;
  	items: readonly PendingApprovalItem[];
  	onRespondAll: (approvalIds: readonly string[], approved: boolean) => void;
  }
  ```
  - Export pure helper `aggregateTier3Impact(items: readonly PendingApprovalItem[])` returning `{ count, totalActiveTasks, totalEstimatedHours, totalOverdueP0, totalDocChunks, hasIrreversible, requiresExplicitCheck }` so unit tests can assert exact risk calculations deterministically.
  - Design-system compliance (Invariant #15): `>= 12px` text, OKLCH CSS variables (`--bg-surface`, `--status-danger-soft`, `--hitl-tier2-rail`, `--hitl-tier3-rail`), Phosphor icons (`Checks`, `ShieldWarning`), zero `transition: all`, no `autoFocus` on destructive buttons, accessible `<label>` + `<input type="checkbox">` for high-impact Tier-3 confirmation.
- **`ExecutiveChatView.tsx`:**
  - Add `handleApproveToolsBatch(approvalIds: readonly string[], approved: boolean)` calling `addToolApprovalResponse({ id, approved })` for each unique ID.
  - Pass `onApproveToolsBatch={handleApproveToolsBatch}` to `MessageList`.
  - Handle `limitNotice?.code === "TOOL_CALL_FAILED"` with tone `"warn"` and `limitLocked` remaining `false`; clear it automatically when the user edits input or sends a new message.
- **`MessageList.tsx`:**
  - First pass over `msg.parts` collects `pendingTier2: PendingApprovalItem[]` and `pendingTier3: PendingApprovalItem[]`.
  - Render `<BulkApprovalBar tier={2} ... />` before the first pending Tier-2 card when `pendingTier2.length >= 2`, and `<BulkApprovalBar tier={3} ... />` before the first pending Tier-3 card when `pendingTier3.length >= 2`.
  - Recognize `workspace_bulk_create_members` in settled HITL card list and render `UndoReceiptBar` on completion (`m.chat_card_bulk_create_members_done({ count })`).
- **`PlanPreviewCard.tsx`:**
  - Add `isBulkCreateMembers = toolName === "workspace_bulk_create_members"` rendering each member's `name`, `role`, `department`, `email`, and `weeklyCapacityHours`.
  - For `isBulkUpdate`, support `rawInput.updates` array rendering each item's `key`, `title`, and per-row before → after diffs (`status`, `priority`, `assigneeId`).

## 6. Atomic Commit Sequence
- [x] **Commit 1 — `feat(workspace): add bulk member creation, per-task bulk update, and member status summary`** (`54ad16d`)
  - Files: `src/shared/types.ts`, `src/worker/workspace/service.ts`, `src/worker/agent/tools/workspace-tools.ts`, `src/plugins/workspace-hub/index.ts`, `src/worker/agent/tools/workspace-tools.test.ts`
  - Proof: `npm run typecheck && npm run test:unit`
- [x] **Commit 2 — `feat(agent): streamline Tier-1 HITL, add bulk policy previews, and surface error telemetry`** (`e910969`)
  - Files: `src/worker/agent/hitl-policy.ts`, `src/worker/agent/hitl-policy.test.ts`, `src/worker/agent/prompts.ts`, `src/worker/agent/prompts.test.ts`, `src/worker/agent/executive-chat-agent.ts`, `tests/worker/agent-hitl.worker.test.ts`
  - Proof: `npm run verify:fast`
- [x] **Commit 3 — `feat(ui): add risk-aware bulk HITL approval bar, batch previews, and error notices`** (`ad45c22`)
  - Files: `src/client/features/chat/cards/BulkApprovalBar.tsx`, `src/client/features/chat/cards/PlanPreviewCard.tsx`, `src/client/features/chat/MessageList.tsx`, `src/client/features/chat/ExecutiveChatView.tsx`, `src/client/features/chat/ActivityTracePill.tsx`, `messages/en.json`, `messages/tr.json`, `tests/unit/message-list.test.ts`
  - Proof: `npm run i18n:compile && npm run verify:fast && npm run build`
- [x] **Commit 4 (Blind Reviewer Round 1 Remediation) — `fix(agent): serialize tool approval frames and fail closed on missing Tier-3 previews`** (`f13caee`)
  - Proof: `npm run verify:fast` (`24/24` files, `123/123` tests, Biome `144` files / `0` errors) + `npm run build` + Blind Reviewer Round 2 `VERDICT: PASS`

## 7. Pitfalls & Platform Guardrails
- **Tool Count Assertions:** `tests/worker/agent-hitl.worker.test.ts` asserts `expect(Object.keys(all.tools)).toHaveLength(13)` — must update to `14` (`9` workspace-hub + `4` knowledge-hub + `1` web-research) and verify disabling `workspace-hub` still leaves `5` tools.
- **Tier-1 Policy Test Update:** `src/worker/agent/hitl-policy.test.ts` currently asserts `decision === "approved"` for Tier-1 writes — update explicitly to `decision === "not-applicable"` with `tier === 1` and verify `tests/worker/agent-hitl.worker.test.ts` parallel upsert test passes with zero synthetic approval events.
- **Paraglide v3 Key Parity (Invariant #14):** Every new message key must be added to **both** `messages/en.json` and `messages/tr.json` and compiled via `npm run i18n:compile` before `tsc`.
- **OKLCH & Turkish Typography Floor (Invariant #15):** Never use CSS `text-transform: uppercase`, never use `transition: all`, keep font size `>= 12px`, and never auto-focus destructive Tier-3 bulk confirm buttons.
- **Worker Imports (Invariant #5 & Biome `noRestrictedImports`):** `src/client/` must never import `src/worker/` or `src/plugins/`; `src/shared/` must never import React, Hono, or Worker bindings.

## 8. Orchestration & Verification Checkpoints
- **WP1 (Backend Data & Tool Contracts):** Commit 1 (`service.ts`, `workspace-tools.ts`, `plugins/workspace-hub/index.ts`, `shared/types.ts`).
- **WP2 (HITL Policy, Prompts & Error Telemetry):** Commit 2 (`hitl-policy.ts`, `prompts.ts`, `executive-chat-agent.ts`, worker tests).
- **WP3 (Risk-Aware Bulk Approval UI, Previews & i18n):** Commit 3 (`BulkApprovalBar.tsx`, `PlanPreviewCard.tsx`, `MessageList.tsx`, `ExecutiveChatView.tsx`, `ActivityTracePill.tsx`, TR/EN messages, unit tests).
- **Blind Reviewer Gate:** Read-only `research` subagent audits full `git diff` against Plan 010 + `docs/INVARIANTS.md` (`PASS` required before archiving to `docs/plans/archive/010-hitl-bulk-approvals-and-agent-reliability.md` and updating `docs/NOW.md`).
- **Final Verification Gate:**
  - `npm run verify:fast` (all unit + worker tests, Biome 0 errors/warnings, 3 `tsc` projects 0 errors)
  - `npm run build` (`vite build` clean)
