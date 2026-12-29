import {AsyncLocalStorage} from 'node:async_hooks';
import {createHmac, randomUUID} from 'node:crypto';
import {context, isSpanContextValid, logs, ROOT_CONTEXT, SpanStatusCode, trace} from '@opentelemetry/api';
import pino from 'pino';
import pretty from 'pino-pretty';
import {EventLogger, getLogLevel} from './logger';
import {restrictedMessage} from './normalizer';
import type {LogError, LogEvent, LogLevel, Logger, LogThreshold} from './types';

type RequestFields = {requestId: string; user_pseudonym?: string};
// Next.js may evaluate instrumentation and route handlers in separate module graphs.
// Share only the storage instance. Its values remain bound to each async request.
const runtime = globalThis as typeof globalThis & {budgetRequestStore?: AsyncLocalStorage<RequestFields>};
const requests = (runtime.budgetRequestStore ??= new AsyncLocalStorage<RequestFields>());
export function requestScope<T>(run: () => T, requestId: string = randomUUID()) {
  return requests.run({requestId}, run);
}
export function pseudonym(id: string, key = process.env.LOG_USER_PSEUDONYM_KEY) {
  if (!id || !key || key.length < 32) return undefined;
  return (
    'usr_' +
    createHmac('sha256', key)
      .update('budgetbuddy:user:' + id)
      .digest('hex')
  );
}
export function identify(value?: string) {
  if (!value || !/^usr_[a-f0-9]{64}$/.test(value)) return;
  const fields = requests.getStore();
  if (fields) fields.user_pseudonym = value;
  trace.getActiveSpan()?.setAttribute('user_pseudonym', value);
}
export function operation<T>(name: string, run: () => Promise<T>, root = false) {
  return trace
    .getTracer('budgetbuddy')
    .startActiveSpan(name, {}, root ? ROOT_CONTEXT : context.active(), async span => {
      try {
        const user = requests.getStore()?.user_pseudonym;
        if (user) span.setAttribute('user_pseudonym', user);
        const result = await run();
        if (result && typeof result === 'object' && 'isError' in result && result.isError)
          span.setStatus({code: SpanStatusCode.ERROR});
        return result;
      } catch (error) {
        span.setStatus({code: SpanStatusCode.ERROR});
        throw error;
      } finally {
        span.end();
      }
    });
}

const severity: Record<LogLevel, number> = {trace: 1, debug: 5, info: 9, warn: 13, error: 17};
const authEnums: Record<string, ReadonlySet<string>> = {
  authStage: new Set([
    'origin',
    'service',
    'payload',
    'session',
    'credential',
    'token',
    'exchange',
    'delegation',
    'grant',
    'scope',
    'sign',
    'request',
    'rate_limit',
    'better-auth',
  ]),
  authMethod: new Set(['api-key', 'oauth', 'session', 'cookie', 'bearer', 'none']),
  authScheme: new Set(['bearer', 'dpop', 'none']),
  authOutcome: new Set(['succeeded', 'rejected', 'failed', 'denied', 'skipped']),
  authReason: new Set([
    'missing_credential',
    'invalid_credential',
    'expired_credential',
    'invalid_claims',
    'invalid_permission',
    'invalid_payload',
    'invalid_scope',
    'insufficient_scope',
    'grant_inactive',
    'rate_limited',
    'service_unavailable',
    'service_auth_failed',
    'untrusted_origin',
    'user_missing',
    'client_mismatch',
    'api_key_not_allowed',
    'unknown',
  ]),
  authLevel: new Set(['debug', 'info', 'warn', 'error']),
};
const authScopes =
  /^(?:mcp:(?:tools|read|write|destructive|attachments)|offline_access)(?: (?:mcp:(?:tools|read|write|destructive|attachments)|offline_access))*$/;
const numericFields = new Set([
  'durationMs',
  'responseCode',
  'dueCount',
  'processedCount',
  'skippedCount',
  'failedCount',
  'scopeCount',
  'missingScopeCount',
  'upstreamStatus',
  'delegationTtlSeconds',
  'transactionCount',
  'executionCount',
  'budgetCount',
  'attemptCount',
  'processed',
  'sent',
  'skippedUnchanged',
  'skippedDuplicate',
  'failed',
]);
const stringFields = new Set([
  'module',
  'middleware',
  'method',
  'tool',
  'deliveryId',
  'periodKey',
  'status',
  'errorCode',
]);
function stripControlCharacters(value: string): string {
  let result = '';
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    result += code < 32 || code === 127 ? ' ' : char;
  }
  return result;
}
function sanitizeErrorMessage(value: string): string | undefined {
  const normalized = stripControlCharacters(value)
    .replace(/\s+/g, ' ')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
    .trim();
  if (!normalized) return undefined;
  return normalized.length > 300 ? `${normalized.slice(0, 297)}...` : normalized;
}

const diagnosticNumbers = new Set([
  'count',
  'totalCount',
  'cachedCount',
  'generatedCount',
  'recurringPaymentCount',
  'deletedCount',
  'attempt',
  'retryCount',
  'ttl',
  'port',
]);
const diagnosticFields = new Set([
  'operation',
  'table',
  'job',
  'logLevel',
  'nodeVersion',
  'event',
  'className',
  'methodName',
]);
const errorTypes = new Set([
  'Error',
  'TypeError',
  'RangeError',
  'SyntaxError',
  'ZodError',
  'DatabaseError',
  'DrizzleQueryError',
  'CacheError',
  'NotFoundError',
  'ConflictError',
  'APIError',
]);

function serializeError(error: LogError, development: boolean, details: boolean): Record<string, unknown> {
  const type = details || errorTypes.has(error.name) ? error.name : 'Error';
  const result: Record<string, unknown> = {type};
  if (error.code) result.code = error.code;
  if (development) {
    if (details) result.message = error.message;
    const stack = details ? error.stack : error.stack?.split('\n').slice(1).join('\n');
    if (stack) result.stack = stack;
    if (error.cause instanceof Error) result.cause = serializeError(error.cause, development, details);
  }
  return result;
}

function stdoutFields(event: LogEvent, development: boolean, details: boolean) {
  const fields: Record<string, unknown> = {};
  if (event.error) fields.err = serializeError(event.error, development, details);
  for (const [key, value] of Object.entries(event)) {
    if (diagnosticNumbers.has(key) && typeof value === 'number' && Number.isFinite(value)) fields[key] = value;
    if (typeof value !== 'string') continue;
    if (diagnosticFields.has(key) && /^[\w.-]{1,70}$/.test(value)) fields[key] = value;
    if (key === 'timezone' && /^[A-Za-z_]+(?:\/[A-Za-z_]+){0,2}$/.test(value)) fields.timezone = value;
    if (key === 'schedule' && /^[\d*, /-]{1,60}$/.test(value)) fields.schedule = value;
    if (key === 'scheduledFor' && /^\d{4}-\d{2}-\d{2}$/.test(value)) fields.scheduledFor = value;
    if (details && value === '[REDACTED]' && /^(authorization|cookie|password|token)$/i.test(key)) fields[key] = value;
  }
  return fields;
}

export function createServiceLogger(
  service: {service: string; runtime: string; version: string},
  threshold: LogThreshold = getLogLevel(process.env.LOG_LEVEL),
): Logger {
  // Pino's default err serializer would flatten our sanitized cause and report its type as Object.
  const options = {level: threshold, base: service, serializers: {err: (err: unknown) => err}};
  const development = service.runtime === 'development';
  const output = development ? pino(options, pretty({sync: true})) : pino(options);
  return new EventLogger(threshold, (event, template) => {
    const span = trace.getActiveSpan()?.spanContext();
    const fields: Record<string, string | number> = {...requests.getStore()};
    for (const [key, value] of Object.entries(event)) {
      if (numericFields.has(key) && typeof value === 'number' && Number.isFinite(value)) fields[key] = value;
      if (stringFields.has(key) && typeof value === 'string' && /^[\w.-]{1,70}$/.test(value)) fields[key] = value;
      if (key === 'errorMessage' && typeof value === 'string') {
        const errorMessage = sanitizeErrorMessage(value);
        if (errorMessage) fields.errorMessage = errorMessage;
      }
      if (
        typeof value === 'string' &&
        Object.prototype.hasOwnProperty.call(authEnums, key) &&
        authEnums[key]!.has(value)
      )
        fields[key] = value;
      if (
        (key === 'requiredScope' || key === 'scopes') &&
        typeof value === 'string' &&
        value.length <= 100 &&
        authScopes.test(value)
      )
        fields[key] = value;
    }
    if (
      typeof event.route === 'string' &&
      /^\/(health|mcp|api\/[A-Za-z]+)(\/:[a-zA-Z]+|\/[a-zA-Z]+)*$/.test(event.route)
    )
      fields.route = event.route;
    if (event.cache === 'hit' || event.cache === 'miss') fields.cache = event.cache;
    if (event.error) fields.error_type = errorTypes.has(event.error.name) ? event.error.name : 'Error';
    const label = restrictedMessage(template, event.level);
    // SDKs, auth callbacks and database errors can contain arbitrary payloads even in development.
    const restrictedSource =
      event.authStage ||
      /^(auth|mcp|redis|cache|pool|drizzle|application|proxy|recurring|.*attachment)/i.test(
        String(fields.module ?? ''),
      );
    const details = development && !restrictedSource;
    const correlation = span && isSpanContextValid(span) ? {trace_id: span.traceId, span_id: span.spanId} : {};
    output[event.level](
      {...fields, ...correlation, ...stdoutFields(event, development, details)},
      details ? event.message : label,
    );
    logs.getLogger('budgetbuddy').emit({
      severityNumber: severity[event.level],
      severityText: event.level.toUpperCase(),
      body: label,
      attributes: fields,
    });
  });
}
