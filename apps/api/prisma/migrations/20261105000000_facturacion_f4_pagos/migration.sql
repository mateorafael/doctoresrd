-- AlterTable
ALTER TABLE "fact_encounters" ADD COLUMN     "arsSentAt" TIMESTAMP(3),
ADD COLUMN     "arsSentChannel" TEXT,
ADD COLUMN     "arsSentReference" TEXT;

-- CreateTable
CREATE TABLE "fact_payments" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "encounterId" TEXT NOT NULL,
    "payer" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "reference" TEXT,
    "batch" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fact_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fact_glosas" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "encounterId" TEXT NOT NULL,
    "paymentId" TEXT,
    "amountCents" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'abierta',
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fact_glosas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fact_glosa_events" (
    "id" TEXT NOT NULL,
    "glosaId" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT NOT NULL,
    "note" TEXT,
    "by" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fact_glosa_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fact_payments_entityId_paidAt_idx" ON "fact_payments"("entityId", "paidAt");

-- CreateIndex
CREATE INDEX "fact_payments_encounterId_idx" ON "fact_payments"("encounterId");

-- CreateIndex
CREATE INDEX "fact_glosas_entityId_status_idx" ON "fact_glosas"("entityId", "status");

-- CreateIndex
CREATE INDEX "fact_glosas_encounterId_idx" ON "fact_glosas"("encounterId");

-- CreateIndex
CREATE INDEX "fact_glosa_events_glosaId_idx" ON "fact_glosa_events"("glosaId");

-- AddForeignKey
ALTER TABLE "fact_glosa_events" ADD CONSTRAINT "fact_glosa_events_glosaId_fkey" FOREIGN KEY ("glosaId") REFERENCES "fact_glosas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

