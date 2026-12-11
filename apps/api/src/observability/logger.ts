/**
 * Structured logger (pino). JSON lines on stdout in production — Railway keeps
 * them in the service's Logs tab — and pretty, colored lines when running
 * locally in a terminal (if pino-pretty is installed).
 *
 * Every line written while handling a request carries its requestId.
 * Secrets are redacted (see REDACT_PATHS and redact.ts).
 *
 * Env: LOG_LEVEL (default "info"; "silent" under `node --test`), LOG_PRETTY=1|0.
 */
import pino, { type Logger, type LoggerOptions } from "pino";
import { getRequestContext } from "./requestContext";

/** Log fields that are always redacted (tokens, passwords, cookies). */
export const REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  "req.headers['stripe-signature']",
  "res.headers['set-cookie']",
  "*.password",
  "*.newPassword",
  "*.token",
  "*.refreshToken",
  "*.accessToken",
  "*.secret",
  "*.apiKey",
  "*.card",
  "password",
  "token",
];

/** Log level from LOG_LEVEL or the environment. */
function defaultLevel(): string {
  if (process.env.LOG_LEVEL?.trim()) return process.env.LOG_LEVEL.trim();
  // Keep `npm test` output readable (node --test sets NODE_TEST_CONTEXT in workers).
  if (process.env.NODE_TEST_CONTEXT) return "silent";
  return "info";
}

/** Pretty logs in local development. */
function wantsPretty(): boolean {
  const flag = process.env.LOG_PRETTY?.trim();
  if (flag === "1" || flag === "true") return true;
  if (flag === "0" || flag === "false") return false;
  if (process.env.NODE_ENV === "production") return false;
  if (!process.stdout.isTTY) return false; // Railway: not a TTY → JSON
  try {
    require.resolve("pino-pretty");
    return true;
  } catch {
    return false;
  }
}

/** Creates the logger. */
function buildLogger(): Logger {
  const options: LoggerOptions = {
    level: defaultLevel(),
    base: { service: "doctoresrd-api" },
    redact: { paths: REDACT_PATHS, censor: "[REDACTED]" },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    // Tag every line with the current request id (when inside a request).
    mixin() {
      const ctx = getRequestContext();
      return ctx ? { requestId: ctx.requestId } : {};
    },
  };
  if (wantsPretty()) {
    return pino({
      ...options,
      transport: {
        target: "pino-pretty",
        options: { colorize: true, translateTime: "SYS:HH:MM:ss", ignore: "pid,hostname,service" },
      },
    });
  }
  // Cloudflare Workers (worker/): no stdout fd, so JSON lines go through console.log.
  if (process.env.DRD_WORKER) return pino(options, { write: (line: string) => console.log(line.trimEnd()) });
  return pino(options);
}

/** Shared logger. */
export const logger: Logger = buildLogger();

/** Named child logger, e.g. logger for "billing" or "mail". */
export function moduleLogger(module: string): Logger {
  return logger.child({ module });
}
