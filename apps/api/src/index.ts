import "dotenv/config";
import { auxiliaresEnabled, billingEnabled } from "./config/features";
import { useFakeData } from "./db/prisma";
import { createApp } from "./app";
import { getAllowedCorsOrigins } from "./config/origins";
import { ensureCie10 } from "./clinicalCodes/paho";
import { ensureAuthSeeded } from "./data/authStore";
import { logger } from "./observability/logger";
import { pruneOldEvents, recordEvent } from "./observability/events";
import { getVersionInfo } from "./observability/version";
import { getBillingMode } from "./services/billing";
import { expireEndedBoosts } from "./services/boostExpiry";
import { getGeocodeService } from "./services/geocoding/service";
import { getGoogleCalendarMode, getMissingGoogleEnv } from "./services/googleCalendar";
import { getMailMode, getMissingMailEnv } from "./services/mail";
import { lapseEndedSubscriptions } from "./services/subscriptionLifecycle";
import { getDataBackend, initDataBackendWithRetry } from "./data/persistence";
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
    // eslint-disable-next-line no-console
    console.error(`Refusing to start: ${errors.join("; ")}`);
    process.exit(1);
  }
}

// DEMO_MODE: refuse to start with real third-party credentials or production URLs (names only).
{
  const problems = demoModeProblems();
  if (problems.length) {
    for (const e of problems) logger.fatal({ demoConfig: e }, `demo config: ${e}`);
    // eslint-disable-next-line no-console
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

// Sweep periodically so lapses / expired boosts are recorded even without traffic.
setInterval(() => {
  lapseEndedSubscriptions();
  expireEndedBoosts();
  getDataBackend().scheduleFlush(0);
}, 60_000).unref();

// Event log retention (DB mode only): prune events older than 90 days, daily.
void pruneOldEvents();
setInterval(() => void pruneOldEvents(), 24 * 60 * 60 * 1000).unref();

// Nightly encrypted backup (docs/backups.md): from 03:00 DR time, once per day;
// the InstaCloud cron on POST /internal/backup covers a suspended instance.
setInterval(() => {
  const h = Number(new Date().toLocaleString("en-US", { timeZone: "America/Santo_Domingo", hour: "numeric", hour12: false }));
  if (h >= 3 && !useFakeData) void import("./services/backup").then((m) => m.backupTick((o, msg) => logger.info(o, msg))).catch(() => {});
}, 15 * 60_000).unref();

// Facturación: encounter projection every 60 s + catch-up on boot (only with BILLING_ENABLED).
if (billingEnabled() && !useFakeData) void import("./facturacion").then((m) => m.startFacturacionJobs());

// Padrón RNC de la DGII (DGII_RNC.zip): se revisa cada hora, importa como máximo una vez cada 20 h.
if (billingEnabled() && !useFakeData) {
  const padron = () => void import("./dgii/padron").then((m) => m.padronTick()).catch(() => {});
  setTimeout(padron, 5 * 60_000).unref();
  setInterval(padron, 60 * 60_000).unref();
}

// Auxiliares notifications: email retries (only with AUXILIARES_ENABLED).
if (auxiliaresEnabled()) {
  setInterval(() => void import("./auxiliares/notifications").then((m) => m.processEmailOutbox()).catch(() => {}), 60_000).unref();
  // B3: close expired permission grants (can() already ignores them; this audits + notifies).
  setInterval(() => void import("./auxiliares/permissions/service").then((m) => m.sweepExpiredGrants()).catch(() => {}), 5 * 60_000).unref();
  setInterval(() => void import("./auxiliares/approvals/service").then((m) => m.sweepExpiredActions()).catch(() => {}), 5 * 60_000).unref();
  // B5: daily retention sweep (photo + email anonymized AUX_RETENTION_MONTHS after the last revocation, default 12).
  setInterval(() => void import("./auxiliares/staff/lifecycle").then((m) => m.anonymizationSweep()).catch(() => {}), 24 * 3_600_000).unref();
}

// AZUL: tasa guardada por el admin (siempre) + cobros por token, reintentos y cancelaciones (BILLING_MODE=azul), cada hora.
if (!useFakeData) void import("./azul/service").then((m) => m.loadPricingOverride()).catch(() => {});
{
  let azulRunning = false;
  setInterval(() => {
    if (azulRunning) return;
    azulRunning = true;
    void import("./azul/service")
      .then(async (m) => {
        if (!m.azulBillingEnabled()) return;
        const rep = await m.runBillingCycle();
        await m.sweepCanceledTokens();
        if (rep.charged + rep.failed + rep.suspended + rep.canceled) logger.info({ azul: rep }, "azul: ciclo de cobro");
      })
      .catch((err) => logger.error({ err }, "azul: ciclo falló"))
      .finally(() => (azulRunning = false));
  }, 60 * 60_000).unref();
}
// HandyPay (BILLING_MODE=handypay): conciliación horaria por GET (nunca cobra; los webhooks son la fuente de verdad).
{
  let hpRunning = false;
  setInterval(() => {
    if (hpRunning) return;
    hpRunning = true;
    void import("./handypay/service")
      .then(async (m) => {
        const rep = await m.reconcile();
        if (rep.updated + rep.suspended + rep.seatChanges + rep.errors) logger.info({ handypay: rep }, "handypay: conciliación");
      })
      .catch((err) => logger.error({ err }, "handypay: conciliación falló"))
      .finally(() => (hpRunning = false));
  }, 60 * 60_000).unref();
}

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
