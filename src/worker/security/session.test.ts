import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import {
	buildAgentRoomName,
	generateWorkspaceId,
	getClientIp,
	getSessionCookieName,
	parseAgentRoomName,
	readVerifiedWorkspaceId,
	readVerifiedWorkspaceIdFromRequest,
	resolveSessionSecret,
	WORKSPACE_ID_RE,
	writeSignedWorkspaceCookie,
} from "./session";

function extractCookiePair(setCookieHeader: string | null): string {
	if (!setCookieHeader) {
		throw new Error("Expected Set-Cookie header");
	}
	return setCookieHeader.split(";")[0] ?? "";
}

describe("session security primitives", () => {
	it("generates unique hyphen-free ws + 24 hex workspace IDs", () => {
		const a = generateWorkspaceId();
		const b = generateWorkspaceId();
		expect(a).toMatch(WORKSPACE_ID_RE);
		expect(b).toMatch(WORKSPACE_ID_RE);
		expect(a).toHaveLength(26);
		expect(a.includes("-")).toBe(false);
		expect(a).not.toBe(b);
	});

	it("selects ae_ws on localhost/127.0.0.1 and __Host-ae_ws everywhere else", () => {
		expect(getSessionCookieName("http://localhost:5173/api/session")).toBe("ae_ws");
		expect(getSessionCookieName("http://127.0.0.1:8787/api/session")).toBe("ae_ws");
		expect(getSessionCookieName("https://demo.workers.dev/api/session")).toBe("__Host-ae_ws");
		expect(getSessionCookieName("https://app.example.com/api/session")).toBe("__Host-ae_ws");
		expect(getSessionCookieName("not-a-url")).toBe("__Host-ae_ws");
	});

	it("fails closed unless ENVIRONMENT is local/development/test when SESSION_SECRET is missing or whitespace", () => {
		expect(resolveSessionSecret({ ENVIRONMENT: "production" })).toBeNull();
		expect(resolveSessionSecret({ ENVIRONMENT: "production", SESSION_SECRET: "   " })).toBeNull();
		expect(resolveSessionSecret({ ENVIRONMENT: "staging" })).toBeNull();
		expect(resolveSessionSecret({ ENVIRONMENT: undefined })).toBeNull();
		expect(
			resolveSessionSecret({ ENVIRONMENT: "production", SESSION_SECRET: " real-secret " }),
		).toBe("real-secret");
		expect(resolveSessionSecret({ ENVIRONMENT: "local" })).toBe(
			"dev-insecure-local-session-secret",
		);
		expect(resolveSessionSecret({ ENVIRONMENT: "development" })).toBe(
			"dev-insecure-local-session-secret",
		);
		expect(resolveSessionSecret({ ENVIRONMENT: "test" })).toBe("dev-insecure-local-session-secret");
	});

	it("extracts cf-connecting-ip and ignores spoofable forwarding headers", () => {
		const withCf = new Request("https://demo.workers.dev/api/session", {
			headers: {
				"cf-connecting-ip": " 203.0.113.7 ",
				"x-forwarded-for": "198.51.100.1",
				"x-client-ip": "192.0.2.9",
			},
		});
		expect(getClientIp(withCf)).toBe("203.0.113.7");

		const withoutCf = new Request("https://demo.workers.dev/api/session", {
			headers: {
				"x-forwarded-for": "198.51.100.1",
				"x-client-ip": "192.0.2.9",
			},
		});
		expect(getClientIp(withoutCf)).toBe("unknown");
	});

	it("parses and validates strict agent room names", () => {
		const wsId = generateWorkspaceId();
		const room = buildAgentRoomName(wsId, "thread_1-abc");
		expect(parseAgentRoomName(room)).toEqual({ workspaceId: wsId, threadId: "thread_1-abc" });

		expect(parseAgentRoomName(`${wsId}--default-thread`)).toBeNull();
		expect(parseAgentRoomName(`${wsId}--a--b`)).toBeNull();
		expect(parseAgentRoomName("invalid--thread-1")).toBeNull();
		expect(parseAgentRoomName(`${wsId}--`)).toBeNull();
		expect(parseAgentRoomName(`${wsId}--${"x".repeat(49)}`)).toBeNull();
		expect(parseAgentRoomName(`${wsId}--bad space`)).toBeNull();
	});

	it("round-trips signed HTTPS __Host-ae_ws cookies and rejects tampering", async () => {
		const env = { ENVIRONMENT: "production", SESSION_SECRET: "super-secret-key-for-tests-123" };
		const wsId = generateWorkspaceId();
		const app = new Hono();

		app.get("/set", async (c) => {
			await writeSignedWorkspaceCookie(c, env, wsId);
			return c.json({ ok: true });
		});
		app.get("/read", async (c) => {
			const verified = await readVerifiedWorkspaceId(c, env);
			return c.json({ verified });
		});

		const setRes = await app.request("https://demo.workers.dev/set");
		const setCookie = setRes.headers.get("set-cookie");
		expect(setCookie).toContain("__Host-ae_ws=");
		expect(setCookie).toContain("HttpOnly");
		expect(setCookie).toContain("Secure");
		expect(setCookie).toContain("SameSite=Lax");
		expect(setCookie).toContain("Path=/");
		expect(setCookie).toContain(`Max-Age=${96 * 3600}`);
		expect(setCookie?.toLowerCase()).not.toContain("domain=");

		const cookiePair = extractCookiePair(setCookie);

		const readRes = await app.request("https://demo.workers.dev/read", {
			headers: { cookie: cookiePair },
		});
		expect(await readRes.json()).toEqual({ verified: wsId });

		const readFromReq = await readVerifiedWorkspaceIdFromRequest(
			new Request("https://demo.workers.dev/agents/executive-chat-agent/room", {
				headers: { cookie: `other=1; ${cookiePair}; another=2` },
			}),
			env,
		);
		expect(readFromReq).toBe(wsId);

		// Wrong cookie name (ae_ws instead of __Host-ae_ws on HTTPS) is rejected
		const downgradedCookie = cookiePair.replace("__Host-ae_ws=", "ae_ws=");
		const downgradeRes = await app.request("https://demo.workers.dev/read", {
			headers: { cookie: downgradedCookie },
		});
		expect(await downgradeRes.json()).toEqual({ verified: null });

		// Tampered workspaceId is rejected
		const otherWsId = generateWorkspaceId();
		const tamperedId = cookiePair.replace(wsId, otherWsId);
		const tamperedRes = await app.request("https://demo.workers.dev/read", {
			headers: { cookie: tamperedId },
		});
		expect(await tamperedRes.json()).toEqual({ verified: null });

		// Tampered signature is rejected (flip 2nd-to-last char: 43rd base64url char holds 2 unused padding bits)
		const flipped = cookiePair.at(-2) === "A" ? "B" : "A";
		const tamperedSig = `${cookiePair.slice(0, -2)}${flipped}${cookiePair.slice(-1)}`;
		const sigRes = await readVerifiedWorkspaceIdFromRequest(
			new Request("https://demo.workers.dev/read", { headers: { cookie: tamperedSig } }),
			env,
		);
		expect(sigRes).toBeNull();

		// Wrong secret is rejected
		const wrongSecret = await readVerifiedWorkspaceIdFromRequest(
			new Request("https://demo.workers.dev/read", { headers: { cookie: cookiePair } }),
			{ ENVIRONMENT: "production", SESSION_SECRET: "different-secret" },
		);
		expect(wrongSecret).toBeNull();

		// Missing production secret fails closed
		const missingSecret = await readVerifiedWorkspaceIdFromRequest(
			new Request("https://demo.workers.dev/read", { headers: { cookie: cookiePair } }),
			{ ENVIRONMENT: "production" },
		);
		expect(missingSecret).toBeNull();
	});

	it("writes non-Secure ae_ws cookie on localhost", async () => {
		const env = { ENVIRONMENT: "local" };
		const wsId = generateWorkspaceId();
		const app = new Hono();
		app.get("/set", async (c) => {
			await writeSignedWorkspaceCookie(c, env, wsId);
			return c.json({ ok: true });
		});

		const setRes = await app.request("http://localhost:5173/set");
		const setCookie = setRes.headers.get("set-cookie");
		expect(setCookie).toContain("ae_ws=");
		expect(setCookie).not.toContain("__Host-ae_ws=");
		expect(setCookie).not.toContain("Secure");

		const cookiePair = extractCookiePair(setCookie);
		const verified = await readVerifiedWorkspaceIdFromRequest(
			new Request("http://localhost:5173/api/workspace/tasks", {
				headers: { cookie: cookiePair },
			}),
			env,
		);
		expect(verified).toBe(wsId);
	});

	it("throws when attempting to write a signed cookie without a production secret", async () => {
		const app = new Hono();
		app.get("/set", async (c) => {
			await writeSignedWorkspaceCookie(c, { ENVIRONMENT: "production" }, generateWorkspaceId());
			return c.json({ ok: true });
		});
		app.onError((err, c) => c.json({ error: err.message }, 503));

		const res = await app.request("https://demo.workers.dev/set");
		expect(res.status).toBe(503);
		expect(await res.json()).toEqual({ error: "SESSION_SECRET is required in production" });
	});
});
