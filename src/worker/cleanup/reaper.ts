import { GLOBAL_MAX_ACTIVE_VECTORS } from "../../shared/constants";
import { countGlobalActiveVectors } from "../db/queries";
import type { AppEnv } from "../env";
import { deleteByIdsBatched } from "../kb/service";
import { buildAgentRoomName, parseAgentRoomName } from "../security/session";

const R2_DELETE_BATCH_SIZE = 1000;
const R2_MAX_LIST_PAGES = 5;
const EXPIRED_REAP_LIMIT = 10;
const LRU_REAP_LIMIT = 6;

export interface PurgeWorkspaceResult {
	deletedDocs: number;
	deletedMemories: number;
	deletedVectors: number;
	deletedR2Keys: number;
}

export async function purgeWorkspace(
	env: AppEnv,
	workspaceId: string,
	options?: { threadIds?: readonly string[] },
): Promise<PurgeWorkspaceResult> {
	if (!workspaceId) {
		return { deletedDocs: 0, deletedMemories: 0, deletedVectors: 0, deletedR2Keys: 0 };
	}

	const [docsRes, chunksRes, memoriesRes] = await env.DB.batch([
		env.DB.prepare("SELECT id, r2_key FROM kb_documents WHERE workspace_id = ?").bind(workspaceId),
		env.DB.prepare("SELECT id FROM kb_document_chunks WHERE workspace_id = ?").bind(workspaceId),
		env.DB.prepare("SELECT id FROM kb_memories WHERE workspace_id = ?").bind(workspaceId),
	]);

	const docRows = (docsRes?.results ?? []) as Array<{ id: string; r2_key: string }>;
	const chunkIds = ((chunksRes?.results ?? []) as Array<{ id: string }>).map((r) => r.id);
	const memoryIds = ((memoriesRes?.results ?? []) as Array<{ id: string }>).map((r) => r.id);

	// 1. Physically delete vectors from both Vectorize indexes (batched <= 1000)
	if (chunkIds.length > 0) {
		await deleteByIdsBatched(env.KB_DOCS_INDEX, chunkIds);
	}
	if (memoryIds.length > 0) {
		await deleteByIdsBatched(env.KB_MEMORIES_INDEX, memoryIds);
	}

	// 2. Collect R2 keys from kb_documents and paginated workspace prefix listing
	const r2Keys = new Set<string>();
	for (const row of docRows) {
		if (row.r2_key) {
			r2Keys.add(row.r2_key);
		}
	}

	let cursor: string | undefined;
	for (let page = 0; page < R2_MAX_LIST_PAGES; page += 1) {
		const listed = await env.KB_BUCKET.list({
			prefix: `workspaces/${workspaceId}/`,
			limit: R2_DELETE_BATCH_SIZE,
			...(cursor ? { cursor } : {}),
		});
		for (const obj of listed.objects) {
			r2Keys.add(obj.key);
		}
		if (!listed.truncated || !listed.cursor) {
			break;
		}
		cursor = listed.cursor;
	}

	const keyList = [...r2Keys];
	for (let i = 0; i < keyList.length; i += R2_DELETE_BATCH_SIZE) {
		await env.KB_BUCKET.delete(keyList.slice(i, i + R2_DELETE_BATCH_SIZE));
	}

	// 3. Best-effort destruction of known thread Durable Objects and WorkspaceHubAgent DO
	if (options?.threadIds && options.threadIds.length > 0 && env.ExecutiveChatAgent) {
		for (const threadId of options.threadIds) {
			const roomName = buildAgentRoomName(workspaceId, threadId);
			if (!parseAgentRoomName(roomName)) {
				continue;
			}
			try {
				const doId = env.ExecutiveChatAgent.idFromName(roomName);
				const stub = env.ExecutiveChatAgent.get(doId);
				await stub.destroy();
			} catch {
				// Missing DO or expected isolate abort on destroy() must never fail purge.
			}
		}
	}
	if (env.WorkspaceHubAgent) {
		try {
			const hubId = env.WorkspaceHubAgent.idFromName(workspaceId);
			const hubStub = env.WorkspaceHubAgent.get(hubId) as unknown as {
				destroy?: () => Promise<void>;
			};
			await hubStub.destroy?.();
		} catch {
			// Missing DO or expected isolate abort on destroy() must never fail purge.
		}
	}

	// 4. Delete all workspace rows in one atomic D1 batch (respecting FK order: tasks -> users, chunks -> docs, job_runs -> scheduled_jobs)
	await env.DB.batch([
		env.DB.prepare("DELETE FROM kb_document_chunks_fts_v2 WHERE workspace_id = ?").bind(
			workspaceId,
		),
		env.DB.prepare("DELETE FROM kb_memories_fts_v2 WHERE workspace_id = ?").bind(workspaceId),
		env.DB.prepare("DELETE FROM kb_document_chunks WHERE workspace_id = ?").bind(workspaceId),
		env.DB.prepare("DELETE FROM kb_documents WHERE workspace_id = ?").bind(workspaceId),
		env.DB.prepare("DELETE FROM kb_memories WHERE workspace_id = ?").bind(workspaceId),
		env.DB.prepare("DELETE FROM job_idempotency_keys WHERE workspace_id = ?").bind(workspaceId),
		env.DB.prepare("DELETE FROM inbox_items WHERE workspace_id = ?").bind(workspaceId),
		env.DB.prepare("DELETE FROM job_runs WHERE workspace_id = ?").bind(workspaceId),
		env.DB.prepare("DELETE FROM scheduled_jobs WHERE workspace_id = ?").bind(workspaceId),
		env.DB.prepare("DELETE FROM audit_actions WHERE workspace_id = ?").bind(workspaceId),
		env.DB.prepare("DELETE FROM tasks WHERE workspace_id = ?").bind(workspaceId),
		env.DB.prepare("DELETE FROM users WHERE workspace_id = ?").bind(workspaceId),
		env.DB.prepare("DELETE FROM workspace_plugins WHERE workspace_id = ?").bind(workspaceId),
		env.DB.prepare("DELETE FROM workspace_usage WHERE workspace_id = ?").bind(workspaceId),
		env.DB.prepare("DELETE FROM counters WHERE name = ?").bind(`task_key:${workspaceId}`),
		env.DB.prepare("DELETE FROM workspaces WHERE id = ?").bind(workspaceId),
	]);

	return {
		deletedDocs: docRows.length,
		deletedMemories: memoryIds.length,
		deletedVectors: chunkIds.length + memoryIds.length,
		deletedR2Keys: keyList.length,
	};
}

export async function handleScheduledCleanup(
	_controller: ScheduledController,
	env: AppEnv,
): Promise<{ reapedExpired: number; reapedLru: number }> {
	const nowIso = new Date().toISOString();
	let reapedExpired = 0;
	let reapedLru = 0;

	const expiredRes = await env.DB.prepare(
		"SELECT id FROM workspaces WHERE expires_at < ? ORDER BY expires_at ASC LIMIT ?",
	)
		.bind(nowIso, EXPIRED_REAP_LIMIT)
		.all<{ id: string }>();

	for (const row of expiredRes.results) {
		try {
			await purgeWorkspace(env, row.id);
			reapedExpired += 1;
		} catch (err) {
			console.warn("[reaper] failed to purge expired workspace", row.id, err);
		}
	}

	let activeVectors = await countGlobalActiveVectors(env.DB);
	if (activeVectors >= GLOBAL_MAX_ACTIVE_VECTORS) {
		const oldestRes = await env.DB.prepare(
			`SELECT id FROM workspaces
			 WHERE EXISTS (
			   SELECT 1 FROM kb_document_chunks c WHERE c.workspace_id = workspaces.id AND c.status = 'active'
			 ) OR EXISTS (
			   SELECT 1 FROM kb_memories m WHERE m.workspace_id = workspaces.id AND m.status = 'active'
			 )
			 ORDER BY last_active_at ASC
			 LIMIT ?`,
		)
			.bind(LRU_REAP_LIMIT)
			.all<{ id: string }>();

		for (const row of oldestRes.results) {
			if (activeVectors < GLOBAL_MAX_ACTIVE_VECTORS) {
				break;
			}
			try {
				const result = await purgeWorkspace(env, row.id);
				reapedLru += 1;
				if (result.deletedVectors > 0) {
					activeVectors = await countGlobalActiveVectors(env.DB);
				}
			} catch (err) {
				console.warn("[reaper] failed to LRU-evict workspace", row.id, err);
			}
		}
	}

	return { reapedExpired, reapedLru };
}
