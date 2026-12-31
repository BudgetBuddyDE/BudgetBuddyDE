import type {LogContext, LogError, LogEvent, LogLevel} from './types';

const reservedEventFields = new Set([
  'level',
  'message',
  'error',
  'err',
  'safeMessage',
  '__proto__',
  'constructor',
  'prototype',
]);
const credentialKey =
  /password|passwd|secret|token|authorization|(?:api|access|pseudonym|private)[-_.]?key|cookie|credential|session|headers|callback|signedUrl|^code$|^state$/i;
const privateKey =
  /^(?:id|user|owner|account|name|data|result|from|to)$|(?:user|owner|account|category|attachment)[-_]?id|username|email|payload|body|params|query|location|fileName|description|information/i;
const financialKey = /transaction(?!Count$)|payment(?!Count$)|amount|balance|budget|iban|recipient|receiver|currency/i;
const redacted = '[REDACTED]';
const placeholders = /%[sdjoO%]/g;
const errorCodes = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EADDRINUSE',
  'ENOENT',
  'EACCES',
  'INTERNAL_ERROR',
  '23505',
  '23503',
  '42P01',
  '42703',
]);

export function redactText(value: string): string {
  return value
    .slice(0, 4096)
    .replace(
      /\b(failed query|query|sql|params|payload|body|(?:set-)?cookie|authorization|otel_exporter_otlp_\w*headers)\s*[:=][\s\S]*/gi,
      `$1: ${redacted}`,
    )
    .replace(/\b(?:bb-|mcp_|re_)[\w-]{8,}/g, redacted)
    .replace(/\b(?:select\s+\S[\s\S]*?\bfrom|insert\s+into|update\s+\S+\s+set|delete\s+from)\s+[\s\S]*/gi, redacted)
    .replace(/\b(Bearer|Basic|DPoP)\s+[^\s,;]+/gi, `$1 ${redacted}`)
    .replace(/\b[a-z][\w+.-]*:\/\/[^\s'"<>]+|\?[^\s'"<>]*=[^\s'"<>]*/gi, redacted)
    .replace(
      /[\w.+-]{1,128}@[\w.-]+\.[\w.-]+|\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b|\beyJ[\w-]+\.[\w-]+\.[\w-]*/gi,
      redacted,
    )
    .replace(
      /((?:password|passwd|secret|token|authorization|(?:api|access|pseudonym|private)[-_.]?key(?:[-_.]?id)?|cookie|credential|session|(?:user|owner|account|category|attachment|transaction|payment)[-_. ]?id|\bid|username|email|amount|balance|budget|iban|recipient|receiver|description|information|\bcode|\bstate)["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s&,;}]+)/gi,
      (_, prefix: string, field: string) => prefix + (field.startsWith('"') ? JSON.stringify(redacted) : redacted),
    )
    .replace(/[\r\n\u2028\u2029]+/g, ' ');
}

function isSensitive(key: string) {
  return credentialKey.test(key) || privateKey.test(key) || financialKey.test(key);
}

/** Use only the original label, never a formatted argument or an exception message. */
export function restrictedMessage(template: string | undefined, level: LogLevel): string {
  const fallback = `Application ${level}`;
  if (!template || template.length > 200 || template !== redactText(template)) return fallback;
  const label = template.replace(/:\s*%[oO]$/, '').replace(placeholders, token => (token === '%%' ? '%' : '[omitted]'));
  return /^[\p{L}][\p{L}\d .%:()'"!;,/_[\]-]*$/u.test(label) ? label : fallback;
}

function sanitizeError(value: Error, seen = new Set<Error>(), restricted = false): LogError {
  seen.add(value);
  const name = value.name === 'Error' ? value.constructor.name : value.name;
  const code = 'code' in value && typeof value.code === 'string' && errorCodes.has(value.code) ? value.code : undefined;
  const external =
    restricted ||
    /^(ZodError|DatabaseError|DrizzleQueryError|APIError|BackendError|ApiClientError)$/.test(name) ||
    'query' in value ||
    'severity' in value ||
    '$metadata' in value ||
    'body' in value ||
    'params' in value;
  const error: LogError = new Error(
    external
      ? redacted
      : redactText(value.message).replace(
          /\b(user|owner|account)\s+(?:id\s+)?(?!not\b|already\b|preferences\b)[\w-]+/gi,
          `$1 ${redacted}`,
        ),
  );
  error.name = /^[A-Za-z][\w.]{0,60}$/.test(name) ? name : 'Error';
  if (code) error.code = code;
  // Keep source locations without exception headers, absolute paths or URL parameters.
  const frames: string[] = [];
  for (const line of value.stack?.slice(0, 16384).split('\n') ?? []) {
    const location = /^\s+at .*?[/\\ (]([\w.-]{1,100}\.[cm]?[jt]sx?:\d+:\d+)\)?\s*$/.exec(line)?.[1];
    if (location) frames.push(`    at ${redactText(location)}`);
    if (frames.length === 12) break;
  }
  error.stack = [error.toString(), ...frames].join('\n').slice(0, 4096);
  if (seen.size < 4 && 'cause' in value && value.cause instanceof Error && !seen.has(value.cause))
    error.cause = sanitizeError(value.cause, seen, external);
  return error;
}

function sanitize(value: unknown, seen = new Set<object>(), depth = 0): unknown {
  if (typeof value === 'string') return redactText(value);
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'function' || typeof value === 'symbol') return '[Unsupported]';
  if (value === null || typeof value !== 'object') return value;
  if (depth > 6 || seen.size >= 100 || seen.has(value)) return '[Circular or too deep]';
  seen.add(value);
  if (value instanceof Error) return sanitizeError(value);
  if (Array.isArray(value)) return value.slice(0, 30).map(item => sanitize(item, seen, depth + 1));
  if (!isPlainObject(value)) return '[Unsupported]';
  const result: LogContext = {};
  for (const key of Object.keys(value).slice(0, 40)) {
    if (key === '__proto__' || key.length > 80) continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !('value' in descriptor)) continue;
    // Report delivery IDs correlate attempts independently of the owner's identity.
    if (
      depth === 0 &&
      key === 'deliveryId' &&
      typeof descriptor.value === 'string' &&
      /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(descriptor.value)
    ) {
      result[key] = descriptor.value;
      continue;
    }
    result[key] = isSensitive(key) ? redacted : sanitize(descriptor.value, seen, depth + 1);
  }
  return result;
}

function isPlainObject(value: unknown): value is LogContext {
  if (value === null || typeof value !== 'object') return false;

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function stringifyJson(value: unknown): string {
  try {
    const result = JSON.stringify(value);
    return result === undefined ? 'undefined' : result;
  } catch {
    return '[Circular]';
  }
}

function stringifyValue(value: unknown): string {
  if (value instanceof Error) return value.toString();
  if (typeof value === 'string') return value;
  if (typeof value === 'object' && value !== null) return stringifyJson(value);
  return String(value);
}

function mergeContext(...contexts: Array<LogContext | undefined>): LogContext {
  const merged: LogContext = {};

  for (const context of contexts) {
    if (!context) continue;

    for (const [key, value] of Object.entries(sanitize(context) as LogContext)) {
      if (!reservedEventFields.has(key)) merged[key] = value;
    }
  }

  return merged;
}

/** Formats a message without relying on Node's `util.format`. */
export function formatLogMessage(template: string, args: readonly unknown[]): string {
  let argumentIndex = 0;
  const formatted = template.replace(placeholders, placeholder => {
    if (placeholder === '%%') return '%';
    if (argumentIndex >= args.length) return placeholder;

    const value = args[argumentIndex++];
    switch (placeholder) {
      case '%s':
      case '%o':
      case '%O':
        return stringifyValue(value);
      case '%d':
        return String(Number(value));
      case '%j':
        return stringifyJson(value);
      default:
        return placeholder;
    }
  });

  const remaining = args.slice(argumentIndex);
  return remaining.length === 0 ? formatted : `${formatted} ${remaining.map(stringifyValue).join(' ')}`;
}

export interface NormalizeLogEventOptions {
  rootContext?: LogContext;
  childContext?: LogContext;
}

/**
 * Separates an Error and optional trailing call metadata before formatting a log event.
 */
export function normalizeLogEvent(
  level: LogLevel,
  message: string | Error,
  args: readonly unknown[],
  options: NormalizeLogEventOptions = {},
): LogEvent {
  const template = typeof message === 'string' ? message.slice(0, 4096) : '';
  const slots = (template.match(placeholders) ?? []).filter(slot => slot !== '%%');
  let error = message instanceof Error ? sanitizeError(message) : undefined;
  const values: unknown[] = [];
  for (const arg of args) {
    if (arg instanceof Error) {
      const clean = sanitizeError(arg);
      error ??= clean;
      // An Error is structured context unless an explicit object slot asks for it.
      if (slots[values.length] === '%o' || slots[values.length] === '%O') values.push(clean);
    } else values.push(arg);
  }
  const metadata =
    values.length > slots.length && isPlainObject(values[values.length - 1]) ? (values.pop() as LogContext) : undefined;
  const context = mergeContext(options.rootContext, options.childContext, metadata);
  const formatted =
    message instanceof Error
      ? error!.toString()
      : formatLogMessage(
          template,
          values.map(value => (value instanceof Error ? value : sanitize(value))),
        );
  return {...context, level, message: redactText(formatted), ...(error && {error})};
}
