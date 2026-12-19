import { LangfuseSpanProcessor } from "@langfuse/otel";
import { propagateAttributes, setLangfuseTracerProvider } from "@langfuse/tracing";
import { LangfuseVercelAiSdkIntegration } from "@langfuse/vercel-ai-sdk";
import { type Span, SpanKind, SpanStatusCode, type Tracer } from "@opentelemetry/api";
import {
	BasicTracerProvider,
	type ReadableSpan,
	type SpanExporter,
} from "@opentelemetry/sdk-trace-base";
import type { AppEnv } from "../env";

const DEFAULT_LANGFUSE_BASE_URL = "https://cloud.langfuse.com";

export interface MinimalExecutionContext {
	waitUntil(promise: Promise<unknown>): void;
}

export interface WorkerTelemetry {
	readonly enabled: boolean;
	readonly tracer: Tracer | null;
	readonly integration: LangfuseVercelAiSdkIntegration | null;
	flush(ctx?: MinimalExecutionContext): Promise<void>;
	withAttributes<T>(
		attrs: {
			sessionId?: string;
			userId?: string;
			tags?: string[];
			metadata?: Record<string, string>;
		},
		fn: () => T,
	): T;
	startSpan(name: string, attributes?: Record<string, string | number | boolean>): Span | null;
}

interface ExportResult {
	code: 0 | 1;
	error?: Error;
}

function toNanoString(hrTime: readonly [number, number]): string {
	return (BigInt(hrTime[0]) * 1_000_000_000n + BigInt(hrTime[1])).toString();
}

function toOtlpValue(value: unknown): Record<string, unknown> {
	if (typeof value === "string") return { stringValue: value };
	if (typeof value === "boolean") return { boolValue: value };
	if (typeof value === "number") {
		return Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value };
	}
	if (Array.isArray(value)) {
		return { arrayValue: { values: value.map(toOtlpValue) } };
	}
	return { stringValue: value === undefined || value === null ? "" : JSON.stringify(value) };
}

function toOtlpAttributes(attrs: Record<string, unknown>): Array<Record<string, unknown>> {
	return Object.entries(attrs).map(([key, value]) => ({
		key,
		value: toOtlpValue(value),
	}));
}

function serializeSpansToOtlpJson(spans: ReadableSpan[]): string {
	const resourceAttributes = spans[0]?.resource.attributes ?? {};
	const otlpSpans = spans.map((span) => {
		const ctx = span.spanContext();
		return {
			traceId: ctx.traceId,
			spanId: ctx.spanId,
			parentSpanId: span.parentSpanContext?.spanId ?? "",
			name: span.name,
			kind: span.kind ?? SpanKind.INTERNAL,
			startTimeUnixNano: toNanoString(span.startTime),
			endTimeUnixNano: toNanoString(span.endTime),
			attributes: toOtlpAttributes(span.attributes as Record<string, unknown>),
			events: span.events.map((ev) => ({
				name: ev.name,
				timeUnixNano: toNanoString(ev.time),
				attributes: toOtlpAttributes((ev.attributes ?? {}) as Record<string, unknown>),
			})),
			status: {
				code:
					span.status.code === SpanStatusCode.ERROR
						? 2
						: span.status.code === SpanStatusCode.OK
							? 1
							: 0,
				message: span.status.message ?? "",
			},
		};
	});

	return JSON.stringify({
		resourceSpans: [
			{
				resource: {
					attributes: toOtlpAttributes(resourceAttributes as Record<string, unknown>),
				},
				scopeSpans: [
					{
						scope: { name: "agentic-executive", version: "0.1.0" },
						spans: otlpSpans,
					},
				],
			},
		],
	});
}

/**
 * Lightweight standards-based fetch() OTLP/JSON SpanExporter for Cloudflare Workers.
 * Avoids Node http/https exporter friction while flowing through LangfuseSpanProcessor
 * so Langfuse's smart default span filtering stays intact.
 */
export function createFetchOtlpExporter(options: {
	baseUrl: string;
	publicKey: string;
	secretKey: string;
	fetchImpl?: typeof fetch;
}): SpanExporter {
	const endpoint = `${options.baseUrl.replace(/\/+$/, "")}/api/public/otel/v1/traces`;
	const authHeader = `Basic ${btoa(`${options.publicKey}:${options.secretKey}`)}`;
	const fetcher = options.fetchImpl ?? fetch;

	return {
		export(spans: ReadableSpan[], resultCallback: (result: ExportResult) => void): void {
			if (spans.length === 0) {
				resultCallback({ code: 0 });
				return;
			}
			const body = serializeSpansToOtlpJson(spans);
			void fetcher(endpoint, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Authorization: authHeader,
					"x-langfuse-ingestion-version": "4",
				},
				body,
			})
				.then((res) => {
					if (res.ok) {
						resultCallback({ code: 0 });
					} else {
						resultCallback({
							code: 1,
							error: new Error(`langfuse_otlp_http_${res.status}`),
						});
					}
				})
				.catch((err) => {
					resultCallback({
						code: 1,
						error: err instanceof Error ? err : new Error("langfuse_otlp_network_error"),
					});
				});
		},
		async shutdown(): Promise<void> {
			// Stateless fetch exporter — nothing to close
		},
		async forceFlush(): Promise<void> {
			// Immediate export mode flushes on span end
		},
	};
}

const NOOP_TELEMETRY: WorkerTelemetry = {
	enabled: false,
	tracer: null,
	integration: null,
	flush: async () => {},
	withAttributes: (_attrs, fn) => fn(),
	startSpan: () => null,
};

/**
 * Creates a Worker-safe Langfuse JS v6 telemetry instance using BasicTracerProvider
 * and exportMode: "immediate" with an uncompressed fetch() OTLP/JSON exporter (Invariant #5).
 * Returns a zero-overhead no-op when LANGFUSE_PUBLIC_KEY or LANGFUSE_SECRET_KEY is absent.
 */
export function createWorkerTelemetry(
	env: Pick<
		AppEnv,
		"LANGFUSE_PUBLIC_KEY" | "LANGFUSE_SECRET_KEY" | "LANGFUSE_BASE_URL" | "ENVIRONMENT"
	>,
	options?: { fetchImpl?: typeof fetch; exporter?: SpanExporter },
): WorkerTelemetry {
	const publicKey = env.LANGFUSE_PUBLIC_KEY?.trim();
	const secretKey = env.LANGFUSE_SECRET_KEY?.trim();
	if (!publicKey || !secretKey) {
		return NOOP_TELEMETRY;
	}

	const baseUrl = env.LANGFUSE_BASE_URL?.trim() || DEFAULT_LANGFUSE_BASE_URL;
	const exporter =
		options?.exporter ??
		createFetchOtlpExporter({
			baseUrl,
			publicKey,
			secretKey,
			fetchImpl: options?.fetchImpl,
		});

	const processor = new LangfuseSpanProcessor({
		exporter,
		publicKey,
		secretKey,
		baseUrl,
		exportMode: "immediate",
		environment: env.ENVIRONMENT ?? "production",
	});

	const provider = new BasicTracerProvider({
		spanProcessors: [processor],
	});
	setLangfuseTracerProvider(provider);

	const tracer = provider.getTracer("agentic-executive", "0.1.0");
	const integration = new LangfuseVercelAiSdkIntegration({ tracer });

	return {
		enabled: true,
		tracer,
		integration,
		async flush(ctx?: MinimalExecutionContext): Promise<void> {
			const promise = processor.forceFlush().catch(() => {});
			if (ctx) {
				ctx.waitUntil(promise);
			} else {
				await promise;
			}
		},
		withAttributes(attrs, fn) {
			return propagateAttributes(attrs, fn);
		},
		startSpan(name, attributes) {
			return tracer.startSpan(name, { attributes });
		},
	};
}
