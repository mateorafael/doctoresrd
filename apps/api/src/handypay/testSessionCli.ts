/**
 * Utilidad de operación (NO la usa la aplicación): crea UNA sesión de suscripción de prueba (médico mensual) en modo test,
 * con un dueño sintético, para verificar de punta a punta que producción recibe y verifica los webhooks de HandyPay.
 *
 *   node apps/api/dist/handypay/testSessionCli.js
 *
 * Solo funciona con HANDYPAY_MODE=test y una llave hp_test_ (la llave live se rechaza). Ignora FREE_MODE a propósito:
 * no activa cobros reales ni cambia BILLING_MODE. No imprime llaves ni secretos; solo la URL de pago y los ids.
 */
import { randomUUID } from "node:crypto";
import { hpUnitCents } from "@doctoresrd/shared";
import { azulStore, SUB_PROVIDER_DEFAULTS } from "../azul/store";
import { createSubscriptionSession } from "./client";
import { getHandypayConfig, handypayCheckoutReady } from "./config";

const OWNER = { ownerType: "doctor" as const, ownerId: "hp-test-doctor-monthly" };

/** CLI: creates a test checkout session (test keys only). */
async function main(): Promise<void> {
  const cfg = getHandypayConfig();
  if (cfg.mode !== "test" || cfg.keyMode !== "test" || !handypayCheckoutReady(cfg)) {
    console.error(JSON.stringify({ ok: false, error: "Se requiere HANDYPAY_MODE=test, llave hp_test_ y secreto de webhook configurados.", mode: cfg.mode, keyMode: cfg.keyMode, webhookSecretSet: !!cfg.webhookSecret }));
    process.exit(2);
  }
  const st = azulStore();
  const unit = hpUnitCents("plan", "monthly");
  if (unit === null) throw new Error("sin precio mensual");
  const existing = await st.getSub(OWNER.ownerType, OWNER.ownerId);
  const sub = existing
    ? await st.updateSub(existing.id, { provider: "handypay" })
    : await st.upsertSub(OWNER.ownerType, OWNER.ownerId, {
        id: randomUUID(), ...OWNER, interval: "monthly", status: "pending", cancelAtPeriodEnd: false, currentPeriodStart: null, currentPeriodEnd: null,
        dataVaultToken: null, cardLast4: null, cardBrand: null, tokenExpiry: null, failedAttempts: 0, pastDueSince: null, nextRetryAt: null, billingEmail: null, buyerTaxId: null,
        ...SUB_PROVIDER_DEFAULTS, provider: "handypay",
      }, { provider: "handypay" });
  const base = `${cfg.frontendUrl}/area?seccion=plan`;
  const session = await createSubscriptionSession({
    amountCents: unit, interval: "monthly", quantity: 1, customerEmail: null, name: "DoctoresRD - Plan medico (mensual) [PRUEBA]",
    successUrl: `${base}&pago=procesando`, cancelUrl: `${base}&pago=cancel`,
    metadata: { drdSubscriptionId: sub.id, ownerType: OWNER.ownerType, ownerId: OWNER.ownerId, line: "plan", plan: "doctor", interval: "monthly", quantity: "1" },
  });
  if (session.id) await st.setSetting(`hp-session:${session.id}`, { subscriptionId: sub.id, line: "plan", interval: "monthly", quantity: 1 }, "ops-test-session");
  console.log(JSON.stringify({ ok: true, url: session.url, sessionId: session.id, drdSubscriptionId: sub.id, amountCents: unit, currency: "usd" }));
  process.exit(0);
}

main().catch((e) => {
  console.error(JSON.stringify({ ok: false, error: (e as Error).message, code: (e as { code?: string }).code }));
  process.exit(1);
});
