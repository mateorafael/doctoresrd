/** Plan elegido al crear la cuenta (Mensual/Anual). Se guarda aunque FREE_MODE esté activo; el checkout lo usa por defecto. */
import type { BillingInterval } from "@doctoresrd/shared";
import { recordEvent } from "../observability/events";
import { azulStore } from "./store";

type SignupPlan = { interval: BillingInterval; chosenAt: string };
/** Storage key of the plan chosen at signup. */
const key = (ownerType: string, ownerId: string) => `signup-plan:${ownerType}:${ownerId}`;

/** Validates a stored plan value. */
function parsePlan(v: unknown): BillingInterval | null {
  return v === "annual" || v === "monthly" ? v : null;
}

/** Nunca hace fallar el registro: si no se puede guardar, queda registrado el error y el checkout usa Mensual. */
export async function saveSignupPlan(ownerType: "doctor" | "institution", ownerId: string, plan: unknown): Promise<SignupPlan | null> {
  const interval = parsePlan(plan);
  if (!interval) return null;
  const v: SignupPlan = { interval, chosenAt: new Date().toISOString() };
  try {
    await azulStore().setSetting(key(ownerType, ownerId), v, ownerId);
    return v;
  } catch (err) {
    recordEvent({ type: "error.unhandled", summary: "No se pudo guardar el plan elegido al registrarse", details: { ownerType, message: err instanceof Error ? err.message : String(err) } });
    return null;
  }
}

/** The plan the owner picked when signing up (null if none). */
export async function getSignupPlan(ownerType: string, ownerId: string): Promise<SignupPlan | null> {
  try {
    const v = (await azulStore().getSetting(key(ownerType, ownerId))) as SignupPlan | undefined;
    return v && parsePlan(v.interval) ? v : null;
  } catch {
    return null;
  }
}
