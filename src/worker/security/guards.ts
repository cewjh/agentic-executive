const SAFE_SEGMENT_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export function isSameOrigin(originHeader: string | null, requestUrl: string): boolean {
	if (!originHeader || originHeader.trim() === "" || originHeader === "null") {
		return false;
	}
	try {
		const origin = new URL(originHeader).origin;
		const expected = new URL(requestUrl).origin;
		return origin !== "null" && origin === expected;
	} catch {
		return false;
	}
}

export function validateWebSocketOrigin(
	req: Request,
): { ok: true } | { ok: false; reason: "missing_origin" | "origin_mismatch" | "cross_site_fetch" } {
	const originHeader = req.headers.get("origin");
	if (!originHeader || originHeader.trim() === "") {
		return { ok: false, reason: "missing_origin" };
	}
	if (!isSameOrigin(originHeader, req.url)) {
		return { ok: false, reason: "origin_mismatch" };
	}
	const secFetchSite = req.headers.get("sec-fetch-site");
	if (secFetchSite !== null && secFetchSite !== "same-origin") {
		return { ok: false, reason: "cross_site_fetch" };
	}
	return { ok: true };
}

export function isSafeSegment(value: string): boolean {
	return SAFE_SEGMENT_RE.test(value);
}
