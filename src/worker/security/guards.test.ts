import { describe, expect, it } from "vitest";
import { isSafeSegment, isSameOrigin, validateWebSocketOrigin } from "./guards";

describe("security guards", () => {
	it("checks exact origin matches and rejects null/malformed/mismatched origins", () => {
		expect(isSameOrigin("https://demo.workers.dev", "https://demo.workers.dev/api/tasks")).toBe(
			true,
		);
		expect(isSameOrigin("http://localhost:5173", "http://localhost:5173/api/session")).toBe(true);
		expect(isSameOrigin("https://evil.example", "https://demo.workers.dev/api/tasks")).toBe(false);
		expect(isSameOrigin("http://demo.workers.dev", "https://demo.workers.dev/api/tasks")).toBe(
			false,
		);
		expect(isSameOrigin("null", "https://demo.workers.dev/api/tasks")).toBe(false);
		expect(isSameOrigin(null, "https://demo.workers.dev/api/tasks")).toBe(false);
		expect(isSameOrigin("not-a-url", "https://demo.workers.dev/api/tasks")).toBe(false);
		expect(isSameOrigin("https://demo.workers.dev", "not-a-url")).toBe(false);
	});

	it("validates WebSocket upgrade origins and Sec-Fetch-Site", () => {
		const validWithHeader = new Request("https://demo.workers.dev/agents/room", {
			headers: {
				origin: "https://demo.workers.dev",
				"sec-fetch-site": "same-origin",
			},
		});
		expect(validateWebSocketOrigin(validWithHeader)).toEqual({ ok: true });

		const validWithoutSecFetch = new Request("https://demo.workers.dev/agents/room", {
			headers: { origin: "https://demo.workers.dev" },
		});
		expect(validateWebSocketOrigin(validWithoutSecFetch)).toEqual({ ok: true });

		const missingOrigin = new Request("https://demo.workers.dev/agents/room");
		expect(validateWebSocketOrigin(missingOrigin)).toEqual({
			ok: false,
			reason: "missing_origin",
		});

		const wrongOrigin = new Request("https://demo.workers.dev/agents/room", {
			headers: { origin: "https://other.workers.dev" },
		});
		expect(validateWebSocketOrigin(wrongOrigin)).toEqual({
			ok: false,
			reason: "origin_mismatch",
		});

		const crossSite = new Request("https://demo.workers.dev/agents/room", {
			headers: {
				origin: "https://demo.workers.dev",
				"sec-fetch-site": "cross-site",
			},
		});
		expect(validateWebSocketOrigin(crossSite)).toEqual({
			ok: false,
			reason: "cross_site_fetch",
		});
	});

	it("accepts only safe URL path segments", () => {
		expect(isSafeSegment("thread_1-ABC")).toBe(true);
		expect(isSafeSegment("a".repeat(64))).toBe(true);
		expect(isSafeSegment("a".repeat(65))).toBe(false);
		expect(isSafeSegment("")).toBe(false);
		expect(isSafeSegment("../etc")).toBe(false);
		expect(isSafeSegment("foo/bar")).toBe(false);
		expect(isSafeSegment("foo.bar")).toBe(false);
	});
});
