import { Hono } from "hono";
import {
	InboxItemKindSchema,
	InboxItemStatusSchema,
	UpdateInboxItemInputSchema,
} from "../../shared/schemas";
import type { InboxItemKind, InboxItemStatus } from "../../shared/types";
import {
	countWorkspaceHubBadges,
	listInboxItems,
	markAllInboxRead,
	notifyWorkspaceHub,
	updateInboxItemStatus,
} from "../scheduling/service";
import type { WorkerAppEnv } from "./session";

export const inboxRoutes = new Hono<WorkerAppEnv>();

inboxRoutes.get("/", async (c) => {
	const statusParam = c.req.query("status") ?? "all";
	const kindParam = c.req.query("kind") ?? "all";
	const limitParam = c.req.query("limit");

	let status: InboxItemStatus | "all" = "all";
	if (statusParam !== "all") {
		const parsedStatus = InboxItemStatusSchema.safeParse(statusParam);
		if (!parsedStatus.success) {
			return c.json({ ok: false, error: "invalid_status_filter" }, 400);
		}
		status = parsedStatus.data;
	}

	let kind: InboxItemKind | "all" = "all";
	if (kindParam !== "all") {
		const parsedKind = InboxItemKindSchema.safeParse(kindParam);
		if (!parsedKind.success) {
			return c.json({ ok: false, error: "invalid_kind_filter" }, 400);
		}
		kind = parsedKind.data;
	}

	let limit = 50;
	if (limitParam !== undefined && limitParam !== "") {
		const parsedLimit = Number(limitParam);
		if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100) {
			return c.json({ ok: false, error: "invalid_limit" }, 400);
		}
		limit = parsedLimit;
	}

	const workspaceId = c.get("workspaceId");
	const [items, badges] = await Promise.all([
		listInboxItems(c.env.DB, workspaceId, { status, kind, limit }),
		countWorkspaceHubBadges(c.env.DB, workspaceId),
	]);

	return c.json({
		ok: true,
		items,
		counts: {
			unreadPassive: badges.unreadPassiveCount,
			unreadAlert: badges.unreadAlertCount,
		},
	});
});

inboxRoutes.patch("/:id", async (c) => {
	const raw = await c.req.json().catch(() => null);
	const parsed = UpdateInboxItemInputSchema.safeParse(raw);
	if (!parsed.success) {
		return c.json({ ok: false, error: "invalid_body" }, 400);
	}

	const workspaceId = c.get("workspaceId");
	const item = await updateInboxItemStatus(
		c.env.DB,
		workspaceId,
		c.req.param("id"),
		parsed.data.status,
	);
	if (!item) {
		return c.json({ ok: false, error: "not_found" }, 404);
	}
	await notifyWorkspaceHub(c.env, workspaceId);
	return c.json({ ok: true, item });
});

inboxRoutes.post("/mark-all-read", async (c) => {
	const workspaceId = c.get("workspaceId");
	await markAllInboxRead(c.env.DB, workspaceId);
	await notifyWorkspaceHub(c.env, workspaceId);
	return c.json({ ok: true });
});
