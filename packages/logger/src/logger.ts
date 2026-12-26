import {writeConsoleEvent} from './console-output';
import {normalizeLogEvent, restrictedMessage} from './normalizer';
import type {LogContext, LogEvent, LogLevel, Logger, LoggerOptions, LogThreshold} from './types';

const levelPriority: Record<LogLevel, number> = {
  trace: 0,
  debug: 1,
  info: 2,
  warn: 3,
  error: 4,
};

function shouldWrite(level: LogLevel, threshold: LogThreshold): boolean {
  return threshold !== 'silent' && levelPriority[level] >= levelPriority[threshold];
}

export class EventLogger implements Logger {
  constructor(
    private readonly threshold: LogThreshold,
    private readonly write: (event: LogEvent, template?: string) => void,
    private readonly context: LogContext = {},
  ) {}

  trace(message: string | Error, ...args: unknown[]): void {
    this.log('trace', message, args);
  }

  debug(message: string | Error, ...args: unknown[]): void {
    this.log('debug', message, args);
  }

  info(message: string | Error, ...args: unknown[]): void {
    this.log('info', message, args);
  }

  warn(message: string | Error, ...args: unknown[]): void {
    this.log('warn', message, args);
  }

  error(message: string | Error, ...args: unknown[]): void {
    this.log('error', message, args);
  }

  child(context: LogContext): Logger {
    return new EventLogger(this.threshold, this.write, {...this.context, ...context});
  }

  private log(level: LogLevel, message: string | Error, args: unknown[]): void {
    if (!shouldWrite(level, this.threshold)) return;

    let event: LogEvent;
    try {
      event = normalizeLogEvent(level, message, args, {childContext: this.context});
    } catch {
      // Even inspecting an unknown thrown value (e.g. a revoked proxy) can throw.
      event = {level, message: 'Unserializable log event'};
    }
    this.write(event, typeof message === 'string' ? message : undefined);
  }
}

/** Creates a logger that sends normalized events to configured sinks or the global console. */
export function createLogger({sinks, context, threshold = 'trace', safeTemplates}: LoggerOptions = {}): Logger {
  return new EventLogger(
    threshold,
    (event, template) => {
      if (safeTemplates) event.message = restrictedMessage(template, event.level);
      if (!sinks?.length) return writeConsoleEvent(globalThis.console, event);
      for (const sink of sinks) sink(event);
    },
    context,
  );
}

/** Creates a logger that drops all events while retaining the Logger API. */
export function createNoopLogger(context: LogContext = {}): Logger {
  return createLogger({context, threshold: 'silent'});
}

/** Parses environment-style values and maps the legacy `crit` level to `error`. */
export function getLogLevel(value: string | undefined): LogThreshold {
  switch (value?.trim().toLowerCase()) {
    case 'trace':
    case 'debug':
    case 'info':
    case 'warn':
    case 'error':
    case 'silent':
      return value.trim().toLowerCase() as LogThreshold;
    default:
      return 'info';
  }
}
