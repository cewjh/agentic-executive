import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { WORKSPACE_TTL_HOURS } from "../../shared/constants";
import type { AppEnv } from "../env";

export const WORKSPACE_ID_RE = /^ws[0-9a-f]{24}$/;
const THREAD_ID_RE = /^[a-zA-Z0-9_-]{1,48}$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const DEV_FALLBACK_SECRET = "dev-insecure-local-session-secret";
const encoder = new TextEncoder();

type SessionEnv = Pick<AppEnv, "ENVIRONMENT" | "SESSION_SECRET">;

function bytesToHex(bytes: Uint8Array): string {
	let hex = "";
	for (const byte of bytes) {
		hex += byte.toString(16).padStart(2, "0");
	}
	return hex;
}

function toBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) {
		binary += String.fromCharCode(byte);
	}
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> | null {
	if (!value || !BASE64URL_RE.test(value)) {
		return null;
	}
	const padded = value.replace(/-/g, "+").replace(/_/g, "/");
	const padLen = (4 - (padded.length % 4)) % 4;
	const base64 = padded + "=".repeat(padLen);
	try {
		const binary = atob(base64);
		const buffer = new ArrayBuffer(binary.length);
		const out = new Uint8Array(buffer);
		for (let i = 0; i < binary.length; i += 1) {
			out[i] = binary.charCodeAt(i);
		}
		return out;
	} catch {
		return null;
	}
}

async function importHmacKey(secret: string, usages: ("sign" | "verify")[]): Promise<CryptoKey> {
	return crypto.subtle.importKey(
		"raw",
		encoder.encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		usages,
	);
}

async function signWorkspaceId(workspaceId: string, secret: string): Promise<string> {
	const key = await importHmacKey(secret, ["sign"]);
	const sigBuffer = await crypto.subtle.sign("HMAC", key, encoder.encode(workspaceId));
	return `${workspaceId}.${toBase64Url(new Uint8Array(sigBuffer))}`;
}

async function verifySignedCookieValue(
	rawValue: string | undefined,
	secret: string,
): Promise<string | null> {
	if (!rawValue) {
		return null;
	}
	const parts = rawValue.split(".");
	if (parts.length !== 2) {
		return null;
	}
	const [workspaceId, sigB64] = parts;
	if (!workspaceId || !sigB64 || !WORKSPACE_ID_RE.test(workspaceId)) {
		return null;
	}
	const sigBytes = fromBase64Url(sigB64);
	if (sigBytes?.byteLength !== 32) {
		return null;
	}
	const key = await importHmacKey(secret, ["verify"]);
	const valid = await crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(workspaceId));
	return valid ? workspaceId : null;
}

function readCookieFromHeader(cookieHeader: string | null, name: string): string | undefined {
	if (!cookieHeader) {
		return undefined;
	}
	for (const part of cookieHeader.split(";")) {
		const eqIdx = part.indexOf("=");
		if (eqIdx === -1) {
			continue;
		}
		const key = part.slice(0, eqIdx).trim();
		if (key !== name) {
			continue;
		}
		const raw = part.slice(eqIdx + 1).trim();
		try {
			return decodeURIComponent(raw);
		} catch {
			return undefined;
		}
	}
	return undefined;
}

export function generateWorkspaceId(): string {
	const bytes = new Uint8Array(12);
	crypto.getRandomValues(bytes);
	return `ws${bytesToHex(bytes)}`;
}

export function getSessionCookieName(requestUrl: string): "__Host-ae_ws" | "ae_ws" {
	try {
		const hostname = new URL(requestUrl).hostname;
		if (hostname === "localhost" || hostname === "127.0.0.1") {
			return "ae_ws";
		}
	} catch {
		// Fail safe to the stricter __Host- cookie prefix.
	}
	return "__Host-ae_ws";
}

export function resolveSessionSecret(env: SessionEnv): string | null {
	const trimmed = env.SESSION_SECRET?.trim();
	if (trimmed) {
		return trimmed;
	}
	if (
		env.ENVIRONMENT === "local" ||
		env.ENVIRONMENT === "development" ||
		env.ENVIRONMENT === "test"
	) {
		return DEV_FALLBACK_SECRET;
	}
	return null;
}

export function getClientIp(request: Request): string {
	const ip = request.headers.get("cf-connecting-ip")?.trim();
	return ip && ip.length > 0 ? ip : "unknown";
}

export function parseAgentRoomName(name: string): { workspaceId: string; threadId: string } | null {
	const parts = name.split("--");
	if (parts.length !== 2) {
		return null;
	}
	const [workspaceId, threadId] = parts;
	if (!workspaceId || !threadId) {
		return null;
	}
	if (!WORKSPACE_ID_RE.test(workspaceId)) {
		return null;
	}
	if (!THREAD_ID_RE.test(threadId) || threadId === "default-thread") {
		return null;
	}
	return { workspaceId, threadId };
}

export function buildAgentRoomName(workspaceId: string, threadId: string): string {
	return `${workspaceId}--${threadId}`;
}

export async function readVerifiedWorkspaceId(c: Context, env: SessionEnv): Promise<string | null> {
	const secret = resolveSessionSecret(env);
	if (!secret) {
		return null;
	}
	const cookieName = getSessionCookieName(c.req.url);
	return verifySignedCookieValue(getCookie(c, cookieName), secret);
}

export async function readVerifiedWorkspaceIdFromRequest(
	req: Request,
	env: SessionEnv,
): Promise<string | null> {
	const secret = resolveSessionSecret(env);
	if (!secret) {
		return null;
	}
	const cookieName = getSessionCookieName(req.url);
	const cookieValue = readCookieFromHeader(req.headers.get("cookie"), cookieName);
	return verifySignedCookieValue(cookieValue, secret);
}

export async function writeSignedWorkspaceCookie(
	c: Context,
	env: SessionEnv,
	workspaceId: string,
): Promise<void> {
	const secret = resolveSessionSecret(env);
	if (!secret) {
		throw new Error("SESSION_SECRET is required in production");
	}
	if (!WORKSPACE_ID_RE.test(workspaceId)) {
		throw new Error("Invalid workspace ID format");
	}
	const cookieName = getSessionCookieName(c.req.url);
	const signedValue = await signWorkspaceId(workspaceId, secret);
	setCookie(c, cookieName, signedValue, {
		httpOnly: true,
		secure: cookieName.startsWith("__Host-"),
		sameSite: "Lax",
		path: "/",
		maxAge: WORKSPACE_TTL_HOURS * 3600,
	});
}
