import type { Express } from "express";
import { auxiliaresEnabled, billingEnabled } from "../config/features";
import { ready } from "../auxiliares/staff/portal";
import { registerFactPermissions } from "./permissions";
import { factOwnerRouter, factStaffRouter } from "./routes";
import { factAdminRouter } from "./routesTariffs";


let staffMounted = false;
/** Called from createApp() only when BILLING_ENABLED. */
export function mountFacturacion(app: Express): void {
  if (!billingEnabled()) return;
  registerFactPermissions();
  app.use("/facturacion", factOwnerRouter());
  app.use("/facturacion-admin", factAdminRouter());
  if (auxiliaresEnabled() && !staffMounted) {
    staffMounted = true;
    ready.use("/facturacion", factStaffRouter()); // /auxiliares/portal/facturacion
  }
}

/** Background jobs (index.ts, flag on). */
export function startFacturacionJobs(): void {
  const run = () => void import("./projection").then((m) => m.projectAll()).catch(() => {});
  setTimeout(run, 5_000).unref(); // catch-up on boot
  setInterval(run, 60_000).unref();
  // Cola fiscal (patrón outbox): reintentos con backoff; backfill de comprobantes de encuentros previos.
  const fiscal = () => void import("./fiscal/jobs").then((m) => m.fiscalTick()).catch(() => {});
  setInterval(fiscal, 30_000).unref();
  // Excel mensual: el día 1 (o al arrancar si faltó) genera el del mes anterior por entidad.
  const monthly = () => void Promise.all([import("./reports"), import("./db")]).then(([m, d]) => m.monthlyReportTick(d.factDb())).catch(() => {});
  setTimeout(monthly, 60_000).unref();
  setInterval(monthly, 3_600_000).unref();
}
