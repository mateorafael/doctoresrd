-- CreateTable
CREATE TABLE "azul_subscriptions" (
    "id" TEXT NOT NULL,
    "ownerType" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "interval" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "currentPeriodStart" TIMESTAMP(3),
    "currentPeriodEnd" TIMESTAMP(3),
    "dataVaultToken" TEXT,
    "cardLast4" TEXT,
    "cardBrand" TEXT,
    "tokenExpiry" TEXT,
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "pastDueSince" TIMESTAMP(3),
    "nextRetryAt" TIMESTAMP(3),
    "billingEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "azul_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "azul_payments" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "orderNumber" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "interval" TEXT NOT NULL,
    "auxCount" INTEGER NOT NULL DEFAULT 0,
    "planCents" INTEGER NOT NULL,
    "auxCents" INTEGER NOT NULL,
    "subtotalCents" INTEGER NOT NULL,
    "itbisCents" INTEGER NOT NULL,
    "totalCents" INTEGER NOT NULL,
    "rate" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "isoCode" TEXT,
    "responseMessage" TEXT,
    "authorizationCode" TEXT,
    "rrn" TEXT,
    "azulOrderId" TEXT,
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "reference" TEXT,
    "receiptNumber" TEXT,
    "invoiceKind" TEXT,
    "refundOfId" TEXT,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "azul_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "azul_terms_acceptances" (
    "id" TEXT NOT NULL,
    "ownerType" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "ipHash" TEXT,
    "userAgent" TEXT,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "azul_terms_acceptances_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "azul_subscriptions_status_currentPeriodEnd_idx" ON "azul_subscriptions"("status", "currentPeriodEnd");

-- CreateIndex
CREATE UNIQUE INDEX "azul_subscriptions_ownerType_ownerId_key" ON "azul_subscriptions"("ownerType", "ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "azul_payments_orderNumber_key" ON "azul_payments"("orderNumber");

-- CreateIndex
CREATE INDEX "azul_payments_subscriptionId_createdAt_idx" ON "azul_payments"("subscriptionId", "createdAt");

-- CreateIndex
CREATE INDEX "azul_terms_acceptances_ownerType_ownerId_idx" ON "azul_terms_acceptances"("ownerType", "ownerId");

-- AddForeignKey
ALTER TABLE "azul_payments" ADD CONSTRAINT "azul_payments_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "azul_subscriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- CreateTable
CREATE TABLE "azul_settings" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "azul_settings_pkey" PRIMARY KEY ("key")
);
