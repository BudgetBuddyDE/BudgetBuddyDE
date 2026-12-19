import {AsyncLocalStorage} from 'node:async_hooks';
import {createHmac, randomUUID} from 'node:crypto';
import {context, isSpanContextValid, logs, ROOT_CONTEXT, SpanStatusCode, trace} from '@opentelemetry/api';
import pino from 'pino';
import pretty from 'pino-pretty';
import {createLogger, getLogLevel} from './logger';
import type {LogEvent, LogLevel, LogThreshold} from './types';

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
export function createServiceLogger(
  service: {service: string; runtime: string; version: string},
  threshold: LogThreshold = getLogLevel(process.env.LOG_LEVEL),
) {
  const options = {level: threshold, base: service};
  const output = service.runtime === 'development' ? pino(options, pretty({sync: true})) : pino(options);
  function sink(event: LogEvent) {
    const span = trace.getActiveSpan()?.spanContext();
    const fields: Record<string, string | number> = {...requests.getStore()};
    for (const [key, value] of Object.entries(event)) {
      if (
        ['durationMs', 'responseCode', 'dueCount', 'processedCount', 'skippedCount', 'failedCount'].includes(key) &&
        typeof value === 'number'
      )
        fields[key] = value;
      if (
        ['module', 'middleware', 'method', 'tool'].includes(key) &&
        typeof value === 'string' &&
        /^[\w.-]{1,70}$/.test(value)
      )
        fields[key] = value;
    }
    if (
      typeof event.route === 'string' &&
      /^\/(health|mcp|api\/[A-Za-z]+)(\/:[a-zA-Z]+|\/[a-zA-Z]+)*$/.test(event.route)
    )
      fields.route = event.route;
    if (event.cache === 'hit' || event.cache === 'miss') fields.cache = event.cache;
    if (event.error)
      fields.error_type = ['Error', 'TypeError', 'RangeError', 'ZodError'].includes(event.error.name)
        ? event.error.name
        : 'Error';
    // Never forward arbitrary strings from SDKs, DB errors or authentication callbacks.
    const message = event.safeMessage === true ? event.message : 'Application ' + event.level;
    const correlation = span && isSpanContextValid(span) ? {trace_id: span.traceId, span_id: span.spanId} : {};
    output[event.level]({...fields, ...correlation}, message);
    logs.getLogger('budgetbuddy').emit({
      severityNumber: severity[event.level],
      severityText: event.level.toUpperCase(),
      body: message,
      attributes: fields,
    });
  }
  return createLogger({threshold, sinks: [sink], safeTemplates: true});
}
