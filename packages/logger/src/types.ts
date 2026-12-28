export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error';

export type LogThreshold = LogLevel | 'silent';

export type LogContext = Record<string, unknown>;

export interface LogError extends Error {
  code?: string;
  cause?: unknown;
}

export interface LogEvent {
  level: LogLevel;
  message: string;
  error?: LogError;
  [key: string]: unknown;
}

/** Receives one normalized log event. */
export type LogSink = (event: LogEvent) => void;

export interface Logger {
  trace(message: string | Error, ...args: unknown[]): void;
  debug(message: string | Error, ...args: unknown[]): void;
  info(message: string | Error, ...args: unknown[]): void;
  warn(message: string | Error, ...args: unknown[]): void;
  error(message: string | Error, ...args: unknown[]): void;
  child(context: LogContext): Logger;
}

export interface LoggerOptions {
  safeTemplates?: boolean;
  /** Destinations that receive normalized events in declaration order. If omitted or empty, uses the global console. */
  sinks?: readonly LogSink[];
  context?: LogContext;
  threshold?: LogThreshold;
}
