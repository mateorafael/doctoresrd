/**
 * Utilidad de operación: muestra qué recibió y verificó producción de HandyPay (sin secretos ni datos personales).
 *
 *   node apps/api/dist/handypay/testStatusCli.js
 *
 * Imprime los últimos eventos de webhook (id, tipo, estado, error) y el estado de la suscripción de prueba y sus pagos.
 */
import { prisma } from "../db/prisma";

/** CLI: prints the HandyPay configuration status (no secrets). */
async function main(): Promise<void> {
  const events = await prisma.handypayWebhookEvent.findMany({ orderBy: { receivedAt: "desc" }, take: 20, select: { id: true, type: true, status: true, error: true, receivedAt: true, processedAt: true } });
  const sub = await prisma.azulSubscription.findUnique({
    where: { ownerType_ownerId: { ownerType: "doctor", ownerId: "hp-test-doctor-monthly" } },
    select: { id: true, provider: true, status: true, interval: true, hpPlanSubId: true, hpPlanStatus: true, currentPeriodStart: true, currentPeriodEnd: true, cancelAtPeriodEnd: true, pastDueSince: true },
  });
  const payments = sub
    ? await prisma.azulPayment.findMany({ where: { subscriptionId: sub.id }, orderBy: { createdAt: "asc" }, select: { orderNumber: true, kind: true, status: true, totalCents: true, itbisCents: true, currency: true, provider: true, providerLine: true, receiptNumber: true } })
    : [];
  console.log(JSON.stringify({ events, testSubscription: sub, payments }, null, 1));
  await prisma.$disconnect();
}
main().catch((e) => { console.error((e as Error).message); process.exit(1); });
