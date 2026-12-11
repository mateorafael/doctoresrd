/**
 * Mounts the Facturación (billing to ARS and patients) module when enabled.
 */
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
  /** Owner and auxiliar billing endpoints. */
  app.use("/facturacion", factOwnerRouter());
  /** Admin billing endpoints (ICD-10 import, settings). */
  app.use("/facturacion-admin", factAdminRouter());
  if (auxiliaresEnabled() && !staffMounted) {
    staffMounted = true;
    ready.use("/facturacion", factStaffRouter()); // /auxiliares/portal/facturacion
  }
}

