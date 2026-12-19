import { LangfuseSpanProcessor } from "@langfuse/otel";
import { propagateAttributes, setLangfuseTracerProvider } from "@langfuse/tracing";
import { LangfuseVercelAiSdkIntegration } from "@langfuse/vercel-ai-sdk";
import {
	type Attributes,
	type Context,
	type Span,
	SpanKind,
	type SpanOptions,
	SpanStatusCode,
	type Tracer,
} from "@opentelemetry/api";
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
	return { stringValue: value === null ? "" : JSON.stringify(value) };
}

function toOtlpAttributes(attrs: Record<string, unknown>): Array<Record<string, unknown>> {
	const out: Array<Record<string, unknown>> = [];
	for (const [key, value] of Object.entries(attrs)) {
		if (value === undefined) continue;
		out.push({ key, value: toOtlpValue(value) });
	}
	return out;
}

function serializeSpansToOtlpJson(spans: ReadableSpan[]): string {
	const resourceAttributes = spans[0]?.resource.attributes ?? {};
	const groups = new Map<
		string,
		{ name: string; version: string; spans: Array<Record<string, unknown>> }
	>();

	for (const span of spans) {
		const scopeName = span.instrumentationScope?.name || "agentic-executive";
		const scopeVersion = span.instrumentationScope?.version || "0.1.0";
		const groupKey = `${scopeName}@${scopeVersion}`;
		let group = groups.get(groupKey);
		if (!group) {
			group = { name: scopeName, version: scopeVersion, spans: [] };
			groups.set(groupKey, group);
		}
		const ctx = span.spanContext();
		group.spans.push({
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
		});
	}

	return JSON.stringify({
		resourceSpans: [
			{
				resource: {
					attributes: toOtlpAttributes(resourceAttributes as Record<string, unknown>),
				},
				scopeSpans: [...groups.values()].map((g) => ({
					scope: { name: g.name, version: g.version },
					spans: g.spans,
				})),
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
	const inFlight = new Set<Promise<void>>();

	return {
		export(spans: ReadableSpan[], resultCallback: (result: ExportResult) => void): void {
			if (spans.length === 0) {
				resultCallback({ code: 0 });
				return;
			}
			const body = serializeSpansToOtlpJson(spans);
			const req = fetcher(endpoint, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Authorization: authHeader,
					"x-langfuse-ingestion-version": "4",
					"x-langfuse-public-key": options.publicKey,
					"x-langfuse-sdk-name": "langfuse-js",
					"x-langfuse-sdk-version": "6.2.0",
				},
				body,
			})
				.then((res) => {
					if (res.ok) {
						resultCallback({ code: 0 });
					} else {
						console.warn(`[langfuse] export_failed http=${res.status}`);
						resultCallback({
							code: 1,
							error: new Error(`langfuse_otlp_http_${res.status}`),
						});
					}
				})
				.catch((err) => {
					console.warn("[langfuse] export_failed network_error");
					resultCallback({
						code: 1,
						error: err instanceof Error ? err : new Error("langfuse_otlp_network_error"),
					});
				});
			inFlight.add(req);
			void req.finally(() => {
				inFlight.delete(req);
			});
		},
		async shutdown(): Promise<void> {
			if (inFlight.size > 0) {
				await Promise.allSettled([...inFlight]);
			}
		},
		async forceFlush(): Promise<void> {
			if (inFlight.size > 0) {
				await Promise.allSettled([...inFlight]);
			}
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

interface CachedTelemetryHandle {
	processor: LangfuseSpanProcessor;
	exporter: SpanExporter;
	provider: BasicTracerProvider;
	tracer: Tracer;
	integration: LangfuseVercelAiSdkIntegration;
}

const PROVIDER_CACHE = new Map<string, CachedTelemetryHandle>();

export interface TurnTraceAttributes {
	sessionId?: string;
	userId?: string;
	tags?: string[];
	metadata?: Record<string, string>;
}

function buildLangfuseSpanAttributes(attrs?: TurnTraceAttributes): Attributes {
	if (!attrs) return {};
	const out: Attributes = {};
	if (attrs.sessionId) out["langfuse.session.id"] = attrs.sessionId;
	if (attrs.userId) out["langfuse.user.id"] = attrs.userId;
	if (attrs.tags && attrs.tags.length > 0) out["langfuse.trace.tags"] = attrs.tags;
	if (attrs.metadata) {
		for (const [k, v] of Object.entries(attrs.metadata)) {
			out[`langfuse.trace.metadata.${k}`] = v;
		}
	}
	return out;
}

/**
 * Wraps an OTel Tracer so every span started within a turn inherits Langfuse
 * session/tag/metadata attributes directly — works cleanly on Cloudflare Workers
 * even when no AsyncLocalStorage ContextManager is registered.
 */
function wrapTracerWithAttributes(base: Tracer, baseAttrs: Attributes): Tracer {
	const mergeOptions = (options?: SpanOptions): SpanOptions => ({
		...options,
		attributes: { ...baseAttrs, ...options?.attributes },
	});
	return {
		startSpan(name: string, options?: SpanOptions, context?: Context): Span {
			return base.startSpan(name, mergeOptions(options), context);
		},
		startActiveSpan<F extends (span: Span) => unknown>(
			name: string,
			arg2: SpanOptions | F,
			arg3?: Context | F,
			arg4?: F,
		): ReturnType<F> {
			if (typeof arg2 === "function") {
				return base.startActiveSpan(name, mergeOptions(), arg2 as F);
			}
			if (typeof arg3 === "function") {
				return base.startActiveSpan(name, mergeOptions(arg2), arg3 as F);
			}
			return base.startActiveSpan(name, mergeOptions(arg2), arg3 as Context, arg4 as F);
		},
	};
}

/**
 * Creates a Worker-safe Langfuse JS v6 telemetry instance using BasicTracerProvider
 * and exportMode: "immediate" with an uncompressed fetch() OTLP/JSON exporter (Invariant #5).
 * - Returns a zero-overhead no-op when LANGFUSE keys are absent OR privacyMode === "zdr".
 * - Disables external base64 media upload by default (mediaUploadEnabled: false).
 * - Reuses a keyed provider per isolate so concurrent turns never overwrite the global slot.
 * - Stamps turnAttributes directly onto every span without relying on NoopContextManager.
 */
export function createWorkerTelemetry(
	env: Pick<
		AppEnv,
		"LANGFUSE_PUBLIC_KEY" | "LANGFUSE_SECRET_KEY" | "LANGFUSE_BASE_URL" | "ENVIRONMENT"
	>,
	options?: {
		fetchImpl?: typeof fetch;
		exporter?: SpanExporter;
		privacyMode?: "standard" | "zdr";
		turnAttributes?: TurnTraceAttributes;
	},
): WorkerTelemetry {
	if (options?.privacyMode === "zdr") {
		return NOOP_TELEMETRY;
	}
	const publicKey = env.LANGFUSE_PUBLIC_KEY?.trim();
	const secretKey = env.LANGFUSE_SECRET_KEY?.trim();
	if (!publicKey || !secretKey) {
		return NOOP_TELEMETRY;
	}

	const baseUrl = env.LANGFUSE_BASE_URL?.trim() || DEFAULT_LANGFUSE_BASE_URL;
	const environment = env.ENVIRONMENT ?? "production";
	const hasCustomTransport = Boolean(options?.fetchImpl || options?.exporter);
	const cacheKey = `${baseUrl}|${publicKey}|${environment}`;

	let handle = hasCustomTransport ? undefined : PROVIDER_CACHE.get(cacheKey);
	if (!handle) {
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
			mediaUploadEnabled: false,
			environment,
		});

		const provider = new BasicTracerProvider({
			spanProcessors: [processor],
		});
		if (!hasCustomTransport) {
			setLangfuseTracerProvider(provider);
		}
		const tracer = provider.getTracer("agentic-executive", "0.1.0");
		const integration = new LangfuseVercelAiSdkIntegration({ tracer });
		handle = { processor, exporter, provider, tracer, integration };
		if (!hasCustomTransport) {
			PROVIDER_CACHE.set(cacheKey, handle);
		}
	}

	const { processor, exporter } = handle;
	const turnSpanAttrs = buildLangfuseSpanAttributes(options?.turnAttributes);
	const hasTurnAttrs = Object.keys(turnSpanAttrs).length > 0;
	const tracer = hasTurnAttrs
		? wrapTracerWithAttributes(handle.tracer, turnSpanAttrs)
		: handle.tracer;
	const integration = hasTurnAttrs
		? new LangfuseVercelAiSdkIntegration({ tracer })
		: handle.integration;

	return {
		enabled: true,
		tracer,
		integration,
		async flush(ctx?: MinimalExecutionContext): Promise<void> {
			const promise = Promise.all([
				processor.forceFlush(),
				exporter.forceFlush ? exporter.forceFlush() : Promise.resolve(),
			])
				.then(() => {})
				.catch(() => {
					console.warn("[langfuse] flush_failed");
				});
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
