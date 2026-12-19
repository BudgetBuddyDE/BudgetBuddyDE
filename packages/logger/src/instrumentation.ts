import {W3CTraceContextPropagator} from '@opentelemetry/core';
import {OTLPLogExporter} from '@opentelemetry/exporter-logs-otlp-proto';
import {OTLPTraceExporter} from '@opentelemetry/exporter-trace-otlp-proto';
import {ExpressInstrumentation} from '@opentelemetry/instrumentation-express';
import {HttpInstrumentation} from '@opentelemetry/instrumentation-http';
import {IORedisInstrumentation} from '@opentelemetry/instrumentation-ioredis';
import {PgInstrumentation} from '@opentelemetry/instrumentation-pg';
import {UndiciInstrumentation} from '@opentelemetry/instrumentation-undici';
import {resourceFromAttributes} from '@opentelemetry/resources';
import {BatchLogRecordProcessor} from '@opentelemetry/sdk-logs';
import {NodeSDK} from '@opentelemetry/sdk-node';
import {BatchSpanProcessor, type ReadableSpan, type SpanExporter} from '@opentelemetry/sdk-trace';

export function cleanSpan(span: ReadableSpan): ReadableSpan {
  const a = span.attributes;
  const attributes: Record<string, string | number> = {};
  for (const k of ['http.response.status_code', 'http.status_code']) if (typeof a[k] === 'number') attributes[k] = a[k];
  for (const k of [
    'http.request.method',
    'http.method',
    'db.operation.name',
    'db.operation',
    'db.system',
    'db.system.name',
    'user_pseudonym',
  ]) {
    const v = a[k];
    if (
      typeof v === 'string' &&
      /^(GET|HEAD|POST|DELETE|PUT|OPTIONS|PATCH|SELECT|UPDATE|INSERT|SET|DEL|INCR|postgresql|redis|usr_[a-f0-9]{64})$/.test(
        v,
      )
    )
      attributes[k] = v;
  }
  const name =
    /^(auth\.(session|exchange)|mcp\.tool\.[a-z_]+|application\.(import\.(preview|commit)|export)|attachment\.sign|recurring\.(process|execute))$/.test(
      span.name,
    )
      ? span.name
      : String(
          attributes['db.operation.name'] ??
            attributes['db.operation'] ??
            attributes['http.request.method'] ??
            attributes['http.method'] ??
            span.instrumentationScope.name,
        );
  // SDK implementations may use prototype getters. Copy only the public fields.
  const {kind, startTime, endTime, duration, ended, resource, instrumentationScope} = span;
  return {
    name,
    kind,
    startTime,
    endTime,
    duration,
    ended,
    resource,
    instrumentationScope,
    attributes,
    spanContext: () => ({...span.spanContext(), traceState: undefined}),
    parentSpanContext: span.parentSpanContext,
    status: {code: span.status.code},
    events: [],
    links: [],
    droppedAttributesCount: 0,
    droppedEventsCount: 0,
    droppedLinksCount: 0,
  };
}
function filteredExporter(): SpanExporter {
  const exporter = new OTLPTraceExporter({timeoutMillis: 3000});
  return {export: (spans, done) => exporter.export(spans.map(cleanSpan), done), shutdown: () => exporter.shutdown()};
}
let sdk: NodeSDK | undefined;
export function startTelemetry(role: 'backend' | 'mcp' | 'webapp', version: string) {
  if (sdk) return;
  if (role !== 'mcp' && (process.env.LOG_USER_PSEUDONYM_KEY?.length ?? 0) < 32)
    console.warn('Account pseudonyms disabled: missing or short key');
  if (process.env.OTEL_SDK_DISABLED === 'true') return;
  const env = process.env;
  function enabled(signal: 'LOGS' | 'TRACES') {
    if (env['OTEL_' + signal + '_EXPORTER'] !== 'otlp') return false;
    const url = URL.parse(env['OTEL_EXPORTER_OTLP_' + signal + '_ENDPOINT'] || env.OTEL_EXPORTER_OTLP_ENDPOINT || '');
    if (url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return true;
    console.warn('Missing or invalid OTLP endpoint for ' + signal);
    return false;
  }
  const logging = enabled('LOGS'),
    tracing = enabled('TRACES');
  if (!logging && !tracing) return;
  try {
    const target = URL.parse(
      env.BACKEND_SERVICE_HOST || env.NEXT_PUBLIC_BACKEND_SERVICE_HOST || 'http://localhost:9000',
    )?.origin;
    const service = env.OTEL_SERVICE_NAME || 'budgetbuddy-' + role;
    // Instrumentation constructors can enable hooks immediately, even before SDK.start().
    const instruments = tracing
      ? [
          ...(role === 'webapp'
            ? []
            : [
                new HttpInstrumentation({ignoreOutgoingRequestHook: () => true}),
                new ExpressInstrumentation(),
                new IORedisInstrumentation(),
              ]),
          ...(role === 'backend'
            ? [new PgInstrumentation()]
            : [new UndiciInstrumentation({ignoreRequestHook: req => req.origin !== target})]),
        ]
      : [];
    const instance = new NodeSDK({
      autoDetectResources: false,
      resource: resourceFromAttributes({
        'service.name': service,
        'service.version': version,
        'deployment.environment.name': env.NODE_ENV || 'development',
      }),
      textMapPropagator: new W3CTraceContextPropagator(),
      metricReaders: [],
      instrumentations: instruments,
      logRecordProcessors: logging
        ? [new BatchLogRecordProcessor({exporter: new OTLPLogExporter({timeoutMillis: 3000})})]
        : [],
      spanProcessors: tracing ? [new BatchSpanProcessor({exporter: filteredExporter()})] : [],
    });
    instance.start();
    if (tracing && role === 'webapp') env.NEXT_OTEL_FETCH_DISABLED = '1';
    sdk = instance;
  } catch {
    console.warn('Telemetry initialization failed');
  }
}
export async function stopTelemetry() {
  const active = sdk;
  sdk = undefined;
  if (!active) return;
  await Promise.race([
    active.shutdown().catch(() => console.warn('Telemetry shutdown failed')),
    new Promise<void>(resolve => setTimeout(resolve, 4000).unref()),
  ]);
}
