/**
 * Server-side logger (winston). Writes to the console and, when OpenTelemetry
 * is enabled (lib/otel.ts), the OTel winston instrumentation also ships each
 * record to the collector with trace_id/span_id attached.
 *
 * Never log request bodies, names, emails, tokens or whole error objects:
 * records leave the machine. Use errorFields() for caught errors.
 */
import winston from "winston";

const isProduction = process.env.NODE_ENV === "production";

const MESSAGE = Symbol.for("message");
const LEVEL = Symbol.for("level");

/**
 * Console output via console.error/warn/log, looked up at call time (winston's
 * own Console transport binds them once, which hides output from test spies
 * and from anything that patches console later).
 */
// winston's typings only expose this class as `winston.transport`, but the
// runtime export is `winston.Transport`.
const TransportBase = (
  winston as unknown as { Transport: new () => winston.transport }
).Transport;

class ConsoleTransport extends TransportBase {
  log(info: Record<symbol, unknown>, callback: () => void) {
    const line = String(info[MESSAGE]);
    const level = info[LEVEL];
    if (level === "error") console.error(line);
    else if (level === "warn") console.warn(line);
    else console.log(line);
    callback();
  }
}

export const logger = winston.createLogger({
  level: process.env.LOG_LEVEL?.trim() || "info",
  defaultMeta: { service: process.env.OTEL_SERVICE_NAME || "shifty-player" },
  format: isProduction
    ? winston.format.combine(winston.format.timestamp(), winston.format.json())
    : winston.format.printf((info) => {
        const { level, message, service, ...meta } = info;
        void service; // same on every line; only useful in shipped records
        const rest = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : "";
        return `${level}: ${message}${rest}`;
      }),
  transports: [new ConsoleTransport()],
});

/** Safe fields for a caught error: its type (and code), never the message. */
export function errorFields(error: unknown): {
  error_type: string;
  error_code?: string;
} {
  const code = (error as { code?: unknown } | null)?.code;
  return {
    error_type: error instanceof Error ? error.name : typeof error,
    ...(typeof code === "string" ? { error_code: code } : {}),
  };
}
