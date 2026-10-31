-- Retención ITBIS 2% del adquirente (DGII NG 06-2023) y RNC del comprador para e-CF 31.
ALTER TABLE "azul_subscriptions" ADD COLUMN "buyerTaxId" TEXT;
ALTER TABLE "azul_payments" ADD COLUMN "buyerTaxId" TEXT;
ALTER TABLE "azul_payments" ADD COLUMN "itbisRetainedCents" INTEGER NOT NULL DEFAULT 0;
