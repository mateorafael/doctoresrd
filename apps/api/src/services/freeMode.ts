/**
 * FREE_MODE: while on, the platform is free and paid billing actions are refused.
 */
import { isDemoMode } from "../config/demoMode";
/**
 * FREE plan (for now): DoctoresRD is free for doctors, laboratories and pharmacies
 * "hasta previo aviso". While on, everyone counts as having an active plan:
 *
 * - Doctors: public (search, profile, booking) once their exequátur is approved by an
 *   admin (verified and not lapsed); they submit it for review without paying.
 * - Pharmacies / laboratories: Buscar Paciente only needs the admin-approved RNC.
 * - No checkouts (plan, boost, facility plan) while free: 409 FREE_MODE.
 *
 * The billing code (fake credits / Stripe) stays intact behind this flag.
 * FREE_MODE=0|false|off|no turns it off; BILLING_MODE=free or FREE_MODE=1 turn it on.
 * Default: ON.
 */
export function isFreeMode(env: NodeJS.ProcessEnv = process.env): boolean {
  if (isDemoMode(env)) return true; // the demo can never charge
  const v = env.FREE_MODE?.trim().toLowerCase();
  if (v && ["0", "false", "off", "no"].includes(v)) return false;
  if (v && ["1", "true", "on", "yes"].includes(v)) return true;
  return true;
}

const FREE_MODE_MESSAGE =
  "DoctoresRD es gratis para doctores, laboratorios y farmacias hasta previo aviso: no hay nada que pagar. / DoctoresRD is free for doctors, laboratories and pharmacies until further notice: nothing to pay.";

/** Error returned for billing actions in free mode. */
export function freeModeConflict(): Error {
  return Object.assign(new Error(FREE_MODE_MESSAGE), { code: "FREE_MODE", status: 409 });
}
