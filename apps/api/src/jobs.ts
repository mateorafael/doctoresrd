/**
 * Background jobs, one list for both runtimes:
 *  - Node (index.ts): each job on its own setInterval, as before.
 *  - Cloudflare Workers (worker/host.ts): the API's Durable Object runs due jobs from an
 *    hourly alarm and, while awake, after requests (throttled to each job's interval).
 * Every job swallows its own errors; a failing job never stops the others.
 */
import { auxiliaresEnabled, billingEnabled } from "./config/features";
import { useFakeData } from "./db/prisma";
import { logger } from "./observability/logger";
import { pruneOldEvents } from "./observability/events";
import { expireEndedBoosts } from "./services/boostExpiry";
import { lapseEndedSubscriptions } from "./services/subscriptionLifecycle";
import { getDataBackend } from "./data/persistence";

type Job = { name: string; everyMs: number; enabled: () => boolean; run: () => Promise<unknown> };

const MIN = 60_000;
const HOUR = 60 * MIN;
/** Ignores a promise's rejection (the job logs its own errors). */
const quiet = (p: Promise<unknown>) => p.catch(() => {});
let azulRunning = false;
let hpRunning = false;

const JOBS: Job[] = [
  // Sweep so lapses / expired boosts are recorded even without traffic.
  { name: "lifecycle", everyMs: MIN, enabled: () => true, run: async () => { lapseEndedSubscriptions(); expireEndedBoosts(); getDataBackend().scheduleFlush(0); } },
  // Event log retention (DB mode only): prune events older than 90 days.
  { name: "pruneEvents", everyMs: 24 * HOUR, enabled: () => true, run: () => quiet(pruneOldEvents()) },
  // Nightly encrypted backup (docs/backups.md): from 03:00 DR time, once per day (Workers: JSON dump).
  {
    name: "backup",
    everyMs: 15 * MIN,
    enabled: () => !useFakeData,
    run: async () => {
      const h = Number(new Date().toLocaleString("en-US", { timeZone: "America/Santo_Domingo", hour: "numeric", hour12: false }));
      if (h >= 3) await quiet(import("./services/backup").then((m) => m.backupTick((o, msg) => logger.info(o, msg))));
    },
  },
  // Facturación: encounter projection, fiscal queue (outbox), monthly Excel.
  { name: "factProjection", everyMs: MIN, enabled: () => billingEnabled() && !useFakeData, run: () => quiet(import("./facturacion/projection").then((m) => m.projectAll())) },
  { name: "factFiscal", everyMs: 30_000, enabled: () => billingEnabled() && !useFakeData, run: () => quiet(import("./facturacion/fiscal/jobs").then((m) => m.fiscalTick())) },
  {
    name: "factMonthly",
    everyMs: HOUR,
    enabled: () => billingEnabled() && !useFakeData,
    run: () => quiet(Promise.all([import("./facturacion/reports"), import("./facturacion/db")]).then(([m, d]) => m.monthlyReportTick(d.factDb()))),
  },
  // Padrón RNC de la DGII: se revisa cada hora, importa como máximo una vez cada 20 h.
  { name: "padron", everyMs: HOUR, enabled: () => billingEnabled() && !useFakeData, run: () => quiet(import("./dgii/padron").then((m) => m.padronTick())) },
  // Auxiliares: email retries, expired grants / approvals, daily retention sweep.
  { name: "auxOutbox", everyMs: MIN, enabled: auxiliaresEnabled, run: () => quiet(import("./auxiliares/notifications").then((m) => m.processEmailOutbox())) },
  { name: "auxGrants", everyMs: 5 * MIN, enabled: auxiliaresEnabled, run: () => quiet(import("./auxiliares/permissions/service").then((m) => m.sweepExpiredGrants())) },
  { name: "auxApprovals", everyMs: 5 * MIN, enabled: auxiliaresEnabled, run: () => quiet(import("./auxiliares/approvals/service").then((m) => m.sweepExpiredActions())) },
  { name: "auxAnonymize", everyMs: 24 * HOUR, enabled: auxiliaresEnabled, run: () => quiet(import("./auxiliares/staff/lifecycle").then((m) => m.anonymizationSweep())) },
  // AZUL (BILLING_MODE=azul): cobros por token, reintentos y cancelaciones.
  {
    name: "azul",
    everyMs: HOUR,
    enabled: () => true,
    run: async () => {
      if (azulRunning) return;
      azulRunning = true;
      try {
        const m = await import("./azul/service");
        if (!m.azulBillingEnabled()) return;
        const rep = await m.runBillingCycle();
        await m.sweepCanceledTokens();
        if (rep.charged + rep.failed + rep.suspended + rep.canceled) logger.info({ azul: rep }, "azul: ciclo de cobro");
      } catch (err) {
        logger.error({ err }, "azul: ciclo falló");
      } finally {
        azulRunning = false;
      }
    },
  },
  // DoctoresRD's own e-CFs (D1/KV bindings on Workers): send/poll due documents, re-enqueue missed payments.
  { name: "platformEcf", everyMs: 5 * MIN, enabled: () => !useFakeData, run: () => quiet(import("./platformEcf/service").then((m) => m.platformEcfTick())) },
  // HandyPay (BILLING_MODE=handypay): conciliación por GET (nunca cobra; los webhooks son la fuente de verdad).
  {
    name: "handypay",
    everyMs: HOUR,
    enabled: () => true,
    run: async () => {
      if (hpRunning) return;
      hpRunning = true;
      try {
        const m = await import("./handypay/service");
        const rep = await m.reconcile();
        if (rep.updated + rep.suspended + rep.seatChanges + rep.errors) logger.info({ handypay: rep }, "handypay: conciliación");
      } catch (err) {
        logger.error({ err }, "handypay: conciliación falló");
      } finally {
        hpRunning = false;
      }
    },
  },
];

/** Node: the original timers (boot catch-ups kept: projection 5 s, padrón 5 min, monthly 1 min). */
export function startNodeJobs(): void {
  const boot: Record<string, number> = { factProjection: 5_000, padron: 5 * MIN, factMonthly: MIN, pruneEvents: 0 };
  for (const j of JOBS) {
    if (!j.enabled()) continue;
    if (j.name in boot) setTimeout(() => void j.run(), boot[j.name]).unref();
    setInterval(() => void j.run(), j.everyMs).unref();
  }
}

/** Workers: run every enabled job whose interval has passed. Returns the names run. */
export async function runDueJobs(lastRun: Map<string, number>, now = Date.now()): Promise<string[]> {
  const due = JOBS.filter((j) => j.enabled() && now - (lastRun.get(j.name) ?? 0) >= j.everyMs);
  for (const j of due) lastRun.set(j.name, now);
  await Promise.all(due.map((j) => j.run().catch(() => {})));
  return due.map((j) => j.name);
}
