/**
 * Which paid billing provider is active.
 */
import { isDemoMode } from "../config/demoMode";
/**
 * Pasarela de cobro de suscripciones (doctor / institución).
 * - BILLING_MODE=handypay → HandyPay (ruta vigente, US$ fijos con ITBIS incluido).
 * - BILLING_MODE=azul     → AZUL (latente; el código se conserva y sigue siendo seleccionable).
 * - otro / sin definir    → ninguna (flujo legado fake/Stripe del plan RD$).
 * FREE_MODE sigue mandando: con FREE_MODE activo no hay checkout, ni suspensión, ni cobros.
 */
type PaidProvider = "handypay" | "azul";

/** Active paid provider, or null. */
export function billingProvider(env: NodeJS.ProcessEnv = process.env): PaidProvider | null {
  if (isDemoMode(env)) return null; // demo: no payment provider, ever
  const v = (env.BILLING_MODE ?? "").trim().toLowerCase();
  return v === "handypay" ? "handypay" : v === "azul" ? "azul" : null;
}

/** Whether HandyPay billing is enabled. */
export function handypayBillingEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return billingProvider(env) === "handypay";
}

/** Proveedor que la interfaz presenta por defecto (copias, /precios): HandyPay salvo BILLING_MODE=azul. */
export function displayedProvider(env: NodeJS.ProcessEnv = process.env): PaidProvider {
  return billingProvider(env) === "azul" ? "azul" : "handypay";
}
