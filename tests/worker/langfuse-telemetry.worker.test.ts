import { SpanStatusCode } from "@opentelemetry/api";
import { describe, expect, it, vi } from "vitest";
import { createWorkerTelemetry } from "../../src/worker/observability/langfuse";
import langfuseSource from "../../src/worker/observability/langfuse.ts?raw";

describe("Langfuse JS v6 Worker Telemetry", () => {
	it("returns a safe no-op when LANGFUSE keys are absent or privacyMode is zdr", async () => {
		const missing = createWorkerTelemetry({});
		expect(missing.enabled).toBe(false);
		expect(missing.tracer).toBeNull();
		expect(missing.integration).toBeNull();
		expect(missing.startSpan("test")).toBeNull();
		await expect(missing.flush()).resolves.toBeUndefined();
		expect(missing.withAttributes({ sessionId: "s1" }, () => 42)).toBe(42);

		const zdr = createWorkerTelemetry(
			{
				LANGFUSE_PUBLIC_KEY: "pk-test",
				LANGFUSE_SECRET_KEY: "sk-test",
			},
			{ privacyMode: "zdr" },
		);
		expect(zdr.enabled).toBe(false);
		expect(zdr.tracer).toBeNull();
	});

	it("exports spans immediately via BasicTracerProvider + fetch OTLP/JSON preserving scope and headers", async () => {
		const calls: Array<{ url: string; init?: RequestInit }> = [];
		const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			calls.push({ url: String(input), init });
			return new Response("{}", { status: 200 });
		}) as unknown as typeof fetch;

		const telemetry = createWorkerTelemetry(
			{
				LANGFUSE_PUBLIC_KEY: "pk-test-123",
				LANGFUSE_SECRET_KEY: "sk-test-456",
				LANGFUSE_BASE_URL: "http://localhost:3000",
				ENVIRONMENT: "test",
			},
			{
				fetchImpl: fetchMock,
				turnAttributes: {
					sessionId: "thread-abc",
					tags: ["locale:tr", "plugin:workspace-hub"],
					metadata: { locale: "tr", privacyMode: "standard" },
				},
			},
		);

		expect(telemetry.enabled).toBe(true);
		const span = telemetry.startSpan("gen_ai.chat", {
			"langfuse.observation.type": "generation",
			"gen_ai.request.model": "gemini-3.5-flash-lite",
		});
		span?.setStatus({ code: SpanStatusCode.OK });
		span?.end();

		const pending: Promise<unknown>[] = [];
		await telemetry.flush({
			waitUntil(p) {
				pending.push(p);
			},
		});
		await Promise.all(pending);

		expect(calls.length).toBeGreaterThanOrEqual(1);
		const req = calls[0];
		expect(req?.url).toBe("http://localhost:3000/api/public/otel/v1/traces");
		const headers = req?.init?.headers as Record<string, string>;
		expect(headers.Authorization).toBe(`Basic ${btoa("pk-test-123:sk-test-456")}`);
		expect(headers["x-langfuse-ingestion-version"]).toBe("4");
		expect(headers["x-langfuse-public-key"]).toBe("pk-test-123");
		expect(headers["x-langfuse-sdk-name"]).toBe("langfuse-js");
		const body = JSON.parse(String(req?.init?.body)) as {
			resourceSpans: Array<{
				scopeSpans: Array<{
					scope: { name: string; version: string };
					spans: Array<{
						name: string;
						attributes: Array<{ key: string; value: Record<string, unknown> }>;
					}>;
				}>;
			}>;
		};
		const exportedSpan = body.resourceSpans[0]?.scopeSpans[0]?.spans[0];
		expect(body.resourceSpans[0]?.scopeSpans[0]?.scope.name).toBe("agentic-executive");
		expect(exportedSpan?.name).toBe("gen_ai.chat");
		const attrMap = new Map((exportedSpan?.attributes ?? []).map((a) => [a.key, a.value]));
		expect(attrMap.get("langfuse.session.id")).toEqual({ stringValue: "thread-abc" });
		expect(attrMap.get("langfuse.trace.metadata.locale")).toEqual({ stringValue: "tr" });
		expect(attrMap.get("langfuse.trace.tags")).toEqual({
			arrayValue: {
				values: [{ stringValue: "locale:tr" }, { stringValue: "plugin:workspace-hub" }],
			},
		});
	});

	it("handles non-OK OTLP export responses gracefully without throwing", async () => {
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		const fetchMock = vi.fn(
			async () => new Response("rate limited", { status: 429 }),
		) as unknown as typeof fetch;

		const telemetry = createWorkerTelemetry(
			{
				LANGFUSE_PUBLIC_KEY: "pk-test-123",
				LANGFUSE_SECRET_KEY: "sk-test-456",
				LANGFUSE_BASE_URL: "http://localhost:3000",
			},
			{ fetchImpl: fetchMock },
		);
		const span = telemetry.startSpan("gen_ai.chat", {
			"langfuse.observation.type": "generation",
			"gen_ai.request.model": "gemini-3.5-flash-lite",
		});
		span?.end();
		await expect(telemetry.flush()).resolves.toBeUndefined();
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(warnSpy).toHaveBeenCalled();
		warnSpy.mockRestore();
	});

	it("never imports @opentelemetry/sdk-node (NodeSDK) in Worker telemetry code", () => {
		expect(langfuseSource).not.toContain("@opentelemetry/sdk-node");
		expect(langfuseSource).not.toMatch(/import\s+[^;]*\bNodeSDK\b/);
	});
});
