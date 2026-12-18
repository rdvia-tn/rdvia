import * as functionsLogger from "firebase-functions/logger";

/** Fields attached to every log entry of a request, for correlation in Cloud Logging. */
export interface LogContext {
  correlationId: string;
  businessId?: string;
  conversationId?: string;
  command?: string;
  uid?: string;
  /** Call document id (hashed provider call id), never the provider id itself. */
  callId?: string;
  /** Push event id (hashed trigger event id). */
  pushId?: string;
  /** True for a command a Rdvia operator runs in a business opened with support access (ADR-0022). */
  support?: boolean;
}

export type LogFields = Record<string, string | number | boolean | null | undefined>;

export interface Logger {
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
  with(extra: Partial<LogContext>): Logger;
}

/**
 * Structured JSON logger (Cloud Logging reads `severity` and `message`; other keys become jsonPayload).
 * Never pass phone numbers, names or message bodies: log ids and masked values only.
 */
export function createLogger(context: LogContext, sink: typeof functionsLogger = functionsLogger): Logger {
  const entry = (fields?: LogFields) => ({ ...context, ...fields });
  return {
    debug: (message, fields) => {
      sink.debug(message, entry(fields));
    },
    info: (message, fields) => {
      sink.info(message, entry(fields));
    },
    warn: (message, fields) => {
      sink.warn(message, entry(fields));
    },
    error: (message, fields) => {
      sink.error(message, entry(fields));
    },
    with: (extra) => createLogger({ ...context, ...extra }, sink),
  };
}
