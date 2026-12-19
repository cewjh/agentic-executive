import { SpanStatusCode } from "@opentelemetry/api";
import { describe, expect, it, vi } from "vitest";
import { createWorkerTelemetry } from "../../src/worker/observability/langfuse";
import langfuseSource from "../../src/worker/observability/langfuse.ts?raw";

describe("Langfuse JS v6 Worker Telemetry", () => {
	it("returns a safe no-op when LANGFUSE keys are absent", async () => {
		const telemetry = createWorkerTelemetry({});
		expect(telemetry.enabled).toBe(false);
		expect(telemetry.tracer).toBeNull();
		expect(telemetry.integration).toBeNull();
		expect(telemetry.startSpan("test")).toBeNull();
		await expect(telemetry.flush()).resolves.toBeUndefined();
		expect(telemetry.withAttributes({ sessionId: "s1" }, () => 42)).toBe(42);
	});

	it("exports spans immediately via BasicTracerProvider + fetch OTLP/JSON and flushes via waitUntil", async () => {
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
			{ fetchImpl: fetchMock },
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
		const body = JSON.parse(String(req?.init?.body)) as {
			resourceSpans: Array<{ scopeSpans: Array<{ spans: Array<{ name: string }> }> }>;
		};
		expect(body.resourceSpans[0]?.scopeSpans[0]?.spans[0]?.name).toBe("gen_ai.chat");
	});

	it("never imports @opentelemetry/sdk-node (NodeSDK) in Worker telemetry code", () => {
		expect(langfuseSource).not.toContain("@opentelemetry/sdk-node");
		expect(langfuseSource).not.toMatch(/import\s+[^;]*\bNodeSDK\b/);
	});
});
