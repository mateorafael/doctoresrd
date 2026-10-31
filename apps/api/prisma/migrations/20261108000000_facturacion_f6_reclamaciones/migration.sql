-- CreateTable
CREATE TABLE "fact_claim_templates" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "arsId" TEXT NOT NULL DEFAULT '',
    "title" TEXT NOT NULL,
    "intro" TEXT,
    "footer" TEXT,
    "updatedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fact_claim_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fact_claim_attachments" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "encounterId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fact_claim_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fact_claims" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "encounterId" TEXT NOT NULL,
    "arsId" TEXT NOT NULL,
    "batchId" TEXT,
    "encf" TEXT NOT NULL,
    "cubreArsCents" INTEGER NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fact_claims_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fact_claim_batches" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "arsId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "cubreArsCents" INTEGER NOT NULL,
    "excluded" JSONB NOT NULL DEFAULT '[]',
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fact_claim_batches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fact_claim_templates_entityId_arsId_key" ON "fact_claim_templates"("entityId", "arsId");

-- CreateIndex
CREATE INDEX "fact_claim_attachments_entityId_encounterId_idx" ON "fact_claim_attachments"("entityId", "encounterId");

-- CreateIndex
CREATE INDEX "fact_claims_entityId_encounterId_idx" ON "fact_claims"("entityId", "encounterId");

-- CreateIndex
CREATE INDEX "fact_claim_batches_entityId_arsId_period_idx" ON "fact_claim_batches"("entityId", "arsId", "period");

-- AddForeignKey
ALTER TABLE "fact_claims" ADD CONSTRAINT "fact_claims_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "fact_claim_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

