/**
 * Mounts the institutions (clinics, hospitals) module routers.
 */
import type { Express } from "express";
import { institucionesEnabled } from "../config/features";
import { instAdminRouter, instF1Router } from "./routesF1";
import { doctorInstRouter, instF2Router } from "./routesF2";
import { instF3Router } from "./routesF3";
import { instF4Router } from "./routesF4";
import { doctorAgendaRouter, instF5Router } from "./routesF5";
import { doctorBillingRouter, instBillingRouter } from "./billingF5";
import { requireInst, instCsrf } from "./auth";
import { azulBillingEnabled } from "../azul/service";
import { institutionAzulRouter } from "../azul/routes";
import { institutionHandypayRouter } from "../handypay/routes";
import { handypayBillingEnabled } from "../services/billingProvider";
import { instAdminReviewsRouter, instF6Router } from "./routesF6";

/** Called from createApp() only when INSTITUCIONES_ENABLED. Off → nothing mounted. */
export function mountInstituciones(app: Express): void {
  if (!institucionesEnabled()) return;
  /** Admin: approve, reject, suspend institutions. */
  app.use("/admin/instituciones", instAdminReviewsRouter());
  app.use("/admin/instituciones", instAdminRouter());
  if (azulBillingEnabled()) app.use("/instituciones/pagos/azul", requireInst(), instCsrf, institutionAzulRouter());
  if (handypayBillingEnabled()) app.use("/instituciones/pagos/handypay", requireInst(), instCsrf, institutionHandypayRouter());
  /** Institution portal routers (registration, affiliations, profile, users, agenda, reviews, billing). */
  app.use("/instituciones", instF1Router());
  app.use("/instituciones", instF2Router());
  app.use("/instituciones", instF3Router());
  app.use("/instituciones", instF4Router());
  app.use("/instituciones", instF5Router());
  app.use("/instituciones", instBillingRouter());
  app.use("/instituciones", instF6Router());
  /** Doctor side: affiliations and billing authorization. */
  app.use("/medico/instituciones", doctorAgendaRouter());
  app.use("/medico/instituciones", doctorBillingRouter());
  app.use("/medico/instituciones", doctorInstRouter());
}
