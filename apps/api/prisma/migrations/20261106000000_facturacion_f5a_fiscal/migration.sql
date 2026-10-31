-- CreateTable
CREATE TABLE "fact_fiscal_docs" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "encounterId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "ecfType" TEXT,
    "buyerTaxId" TEXT,
    "buyerName" TEXT,
    "amountCents" INTEGER NOT NULL,
    "itbisCents" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'pendiente_envio',
    "encf" TEXT,
    "trackId" TEXT,
    "signedXml" TEXT,
    "qrUrl" TEXT,
    "securityCode" TEXT,
    "issuedAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "rejectReason" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedUntil" TIMESTAMP(3),
    "lastError" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "retentionUntil" TIMESTAMP(3) NOT NULL,
    "replacesId" TEXT,
    "referencesId" TEXT,
    "creditReason" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fact_fiscal_docs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fact_fiscal_events" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "from" TEXT,
    "to" TEXT NOT NULL,
    "detail" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fact_fiscal_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fact_ecf_sequences" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "ecfType" TEXT NOT NULL,
    "next" BIGINT NOT NULL,
    "last" BIGINT NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fact_ecf_sequences_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fact_fiscal_docs_idempotencyKey_key" ON "fact_fiscal_docs"("idempotencyKey");

-- CreateIndex
CREATE INDEX "fact_fiscal_docs_entityId_status_idx" ON "fact_fiscal_docs"("entityId", "status");

-- CreateIndex
CREATE INDEX "fact_fiscal_docs_encounterId_idx" ON "fact_fiscal_docs"("encounterId");

-- CreateIndex
CREATE INDEX "fact_fiscal_docs_status_nextAttemptAt_idx" ON "fact_fiscal_docs"("status", "nextAttemptAt");

-- CreateIndex
CREATE UNIQUE INDEX "fact_fiscal_docs_entityId_encf_key" ON "fact_fiscal_docs"("entityId", "encf");

-- CreateIndex
CREATE INDEX "fact_fiscal_events_docId_idx" ON "fact_fiscal_events"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "fact_ecf_sequences_entityId_ecfType_key" ON "fact_ecf_sequences"("entityId", "ecfType");

-- AddForeignKey
ALTER TABLE "fact_fiscal_events" ADD CONSTRAINT "fact_fiscal_events_docId_fkey" FOREIGN KEY ("docId") REFERENCES "fact_fiscal_docs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

