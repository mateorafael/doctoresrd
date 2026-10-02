/**
 * Step 16 persistence entry point: one DataBackend per process, chosen at
 * startup (USE_FAKE_DATA), plus the Express middleware that makes every
 * mutating request wait for its changes to be committed to Postgres.
 */
import type { NextFunction, Request, Response } from "express";
import { useFakeData } from "../../config/dataMode";
import { moduleLogger } from "../../observability/logger";
import { getRequestId } from "../../observability/requestContext";
import { MemoryDataBackend, PrismaDataBackend, type DataBackend } from "./backend";

export { MemoryDataBackend, PrismaDataBackend, syncSpecialtyCatalog, type DataBackend } from "./backend";

const log = moduleLogger("persistence");

let backend: DataBackend | null = null;

function createBackend(): DataBackend {
  if (useFakeData) return new MemoryDataBackend();
  // Lazy: only DB mode needs the generated Prisma client.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { prisma } = require("../../db/prisma") as typeof import("../../db/prisma");
  return new PrismaDataBackend(prisma);
}

export function getDataBackend(): DataBackend {
  if (!backend) backend = createBackend();
  return backend;
}

/** Tests: swap the backend (null → default for the current mode). */
export function setDataBackend(next: DataBackend | null): void {
  backend = next;
}

/** Load stores from the database (DB mode). */
export async function initDataBackend(): Promise<DataBackend> {
  const b = getDataBackend();
  await b.init();
  return b;
}

/**
 * Keep trying to load the stores until it works (database down at boot, or the
 * new image started before `prisma migrate deploy`). Meanwhile the API answers
 * 503 SERVICE_STARTING (readinessMiddleware) and /health reports ready=false.
 */
export async function initDataBackendWithRetry(opts: { maxDelayMs?: number } = {}): Promise<DataBackend> {
  const b = getDataBackend();
  let delay = 2000;
  for (;;) {
    try {
      await b.init();
      return b;
    } catch (err) {
      log.error(
        { err: { message: String((err as Error)?.message ?? err).slice(0, 500) }, retryInMs: delay },
        "could not load data from the database; retrying (API answers 503 meanwhile)"
      );
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(delay * 2, opts.maxDelayMs ?? 30_000);
    }
  }
}

/** 503 for every route but /health until the stores are loaded (DB mode). */
export function readinessMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (getDataBackend().ready || req.path === "/health") {
    next();
    return;
  }
  res.setHeader("Retry-After", "5");
  res.status(503).json({
    error: "El servicio está iniciando. Intenta de nuevo en unos segundos.",
    code: "SERVICE_STARTING",
  });
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
/** GET endpoints that change stored state (OAuth callback saves the calendar connection). */
const MUTATING_GET_PATHS = new Set(["/auth/google/callback"]);

const PERSIST_FAILED_BODY = (requestId: string | null) =>
  JSON.stringify({
    error: {
      code: "PERSISTENCE_FAILED",
      message: "No pudimos guardar el cambio. Intenta de nuevo en unos segundos.",
      requestId,
    },
    code: "PERSISTENCE_FAILED",
  });

/**
 * DB mode: hold the response of every mutating request (POST/PUT/PATCH/DELETE)
 * until its in-memory changes are committed to Postgres. If the write fails the
 * client gets 503 PERSISTENCE_FAILED instead of a success it can't rely on (the
 * stores are reloaded from Postgres, so the change is rolled back everywhere).
 * GETs (which may refresh derived fields) and post-response work (e.g. calendar
 * sync) schedule a debounced background flush.
 */
export function persistenceMiddleware(req: Request, res: Response, next: NextFunction): void {
  const b = getDataBackend();
  if (b.mode === "memory") {
    next();
    return;
  }
  res.on("finish", () => b.scheduleFlush());
  if (SAFE_METHODS.has(req.method) && !MUTATING_GET_PATHS.has(req.path)) {
    next();
    return;
  }
  const generationAtStart = b.generation;
  const originalEnd = res.end.bind(res) as (...args: unknown[]) => Response;
  let intercepted = false;
  (res as unknown as { end: (...args: unknown[]) => Response }).end = (...args: unknown[]) => {
    if (intercepted) return originalEnd(...args);
    intercepted = true;
    b.flush()
      .then(() => {
        if (b.generation !== generationAtStart) {
          throw new Error("stores were reloaded while this request was running");
        }
        originalEnd(...args);
      })
      .catch((err) => {
        log.error({ err: { message: (err as Error)?.message }, method: req.method, path: req.path }, "request changes not persisted");
        if (res.headersSent) {
          originalEnd(...args);
          return;
        }
        const body = PERSIST_FAILED_BODY(getRequestId() ?? null);
        res.statusCode = 503;
        res.removeHeader("ETag");
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Content-Length", Buffer.byteLength(body));
        originalEnd(body);
      });
    return res;
  };
  next();
}
