-- HandyPay (BILLING_MODE=handypay): mismas tablas de suscripciones/pagos, con pasarela, ids de HandyPay y moneda.
ALTER TABLE "azul_subscriptions" ADD COLUMN "provider" TEXT NOT NULL DEFAULT 'azul';
ALTER TABLE "azul_subscriptions" ADD COLUMN "hpPlanSubId" TEXT;
ALTER TABLE "azul_subscriptions" ADD COLUMN "hpSeatsSubId" TEXT;
ALTER TABLE "azul_subscriptions" ADD COLUMN "hpPlanStatus" TEXT;
ALTER TABLE "azul_subscriptions" ADD COLUMN "hpSeatsStatus" TEXT;
ALTER TABLE "azul_subscriptions" ADD COLUMN "hpSeatQty" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "azul_subscriptions" ADD COLUMN "hpCustomerId" TEXT;
ALTER TABLE "azul_payments" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'DOP';
ALTER TABLE "azul_payments" ADD COLUMN "provider" TEXT NOT NULL DEFAULT 'azul';
ALTER TABLE "azul_payments" ADD COLUMN "providerRef" TEXT;
ALTER TABLE "azul_payments" ADD COLUMN "providerLine" TEXT;
CREATE INDEX "azul_payments_providerRef_idx" ON "azul_payments"("providerRef");

CREATE TABLE "handypay_webhook_events" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "eventAt" TIMESTAMP(3),
    "error" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    CONSTRAINT "handypay_webhook_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "handypay_webhook_events_receivedAt_idx" ON "handypay_webhook_events"("receivedAt");
