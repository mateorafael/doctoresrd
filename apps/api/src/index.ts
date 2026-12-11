/**
 * Node entry point: loads config, connects the database, starts the HTTP server
 * and the scheduled jobs. On Cloudflare the ApiHost Durable Object is used instead.
 */
import "dotenv/config";
import { startNodeJobs } from "./jobs";
import { useFakeData } from "./db/prisma";
import { createApp } from "./app";
import { getAllowedCorsOrigins } from "./config/origins";
import { ensureCie10 } from "./clinicalCodes/paho";
import { ensureAuthSeeded } from "./data/authStore";
import { logger } from "./observability/logger";
import { recordEvent } from "./observability/events";
import { getVersionInfo } from "./observability/version";
import { getBillingMode } from "./services/billing";
import { getGeocodeService } from "./services/geocoding/service";
import { getGoogleCalendarMode, getMissingGoogleEnv } from "./services/googleCalendar";
import { getMailMode, getMissingMailEnv } from "./services/mail";
import { initDataBackendWithRetry } from "./data/persistence";
import { checkSecurityConfig } from "./config/security";
import { demoModeProblems } from "./config/demoMode";
import { startRateLimitPersistence, type RateLimitHitDelegate } from "./services/rateLimit";

// Refuse to start in production with insecure secrets (weak JWT_SECRET, no
// TOKEN_ENCRYPTION_KEY in database mode). Names only are logged, never values.
{
  const { errors, warnings } = checkSecurityConfig();
  for (const w of warnings) logger.warn({ securityConfig: w }, `security config: ${w}`);
  if (errors.length) {
    for (const e of errors) logger.fatal({ securityConfig: e }, `security config: ${e}`);
     
    console.error(`Refusing to start: ${errors.join("; ")}`);
    process.exit(1);
  }
}

// DEMO_MODE: refuse to start with real third-party credentials or production URLs (names only).
{
  const problems = demoModeProblems();
  if (problems.length) {
    for (const e of problems) logger.fatal({ demoConfig: e }, `demo config: ${e}`);
     
    console.error(`Refusing to start: ${problems.join("; ")}`);
    process.exit(1);
  }
}

ensureAuthSeeded();

const PORT = Number(process.env.PORT) || 3001;

process.on("unhandledRejection", (reason) => {
  logger.error({ err: reason }, "unhandled promise rejection");
  recordEvent({
    type: "error.unhandled",
    summary: "Promesa rechazada sin manejar en el servidor",
    details: {
      message: reason instanceof Error ? reason.message : String(reason),
      stack: reason instanceof Error ? (reason.stack ?? "").split("\n").slice(0, 8).join("\n") : undefined,
    },
  });
});

process.on("uncaughtException", (err) => {
  logger.fatal({ err }, "uncaught exception; exiting");
  // Let Railway restart the process (restartPolicyType = ON_FAILURE).
  setTimeout(() => process.exit(1), 200).unref();
});

// Background jobs (jobs.ts; the Cloudflare Worker runs the same list from its Durable Object).
startNodeJobs();
// AZUL: tasa guardada por el admin (siempre).
if (!useFakeData) void import("./azul/service").then((m) => m.loadPricingOverride()).catch(() => {});

/** Boots the API. */
async function main(): Promise<void> {
  const app = createApp();
  // Listen right away; in database mode every route but /health answers
  // 503 SERVICE_STARTING until the stores are loaded from Postgres (normally
  // ~1 s). If the database is down or the schema is behind (image deployed
  // before `prisma migrate deploy`), keep retrying instead of serving an empty
  // site or crash-looping.
  void initDataBackendWithRetry().then(async () => {
    if (useFakeData) return;
    // Rate limits backed by Postgres (rate_limit_hits): survive redeploys, shared by instances.
    const { prisma } = await import("./db/prisma");
    await startRateLimitPersistence(prisma.rateLimitHit as unknown as RateLimitHitDelegate, (err) =>
      logger.warn({ err: { message: String((err as Error)?.message ?? err).slice(0, 300) } }, "rate limit persistence failed (limits stay in memory)")
    );
  });
  void ensureCie10(); // warm the OMS/OPS CIE-10 (read from the OPS site, cached)
  app.listen(PORT, () => {
    const gcal = getGoogleCalendarMode();
    const mail = getMailMode();
    const v = getVersionInfo();
    logger.info(
      {
        port: PORT,
        version: v.version,
        dataMode: v.dataMode,
        useFakeData,
        billingMode: getBillingMode(),
        corsOrigins: getAllowedCorsOrigins(),
        googleCalendar: gcal,
        googleCalendarMissingEnv: gcal === "configured" ? [] : getMissingGoogleEnv(),
        geocoder: getGeocodeService().providerName,
        mail,
        mailMissingEnv: mail === "configured" ? [] : getMissingMailEnv(),
      },
      `API listening on http://localhost:${PORT} (version ${v.version}, ${v.dataMode} data)`
    );
  });
}

void main();
