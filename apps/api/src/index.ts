import "dotenv/config";
import { useFakeData } from "./db/prisma";
import { createApp } from "./app";
import { getAllowedCorsOrigins } from "./config/origins";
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
import { getDataBackend, initDataBackend } from "./data/persistence";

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

async function main(): Promise<void> {
  // Database mode: load every store from Postgres before serving any request.
  // If the database is unreachable, exit so the platform restarts us (never
  // serve an empty site).
  try {
    await initDataBackend();
  } catch (err) {
    logger.fatal({ err: { message: (err as Error)?.message } }, "could not load data from the database; exiting");
    setTimeout(() => process.exit(1), 200).unref();
    return;
  }
  const app = createApp();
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
