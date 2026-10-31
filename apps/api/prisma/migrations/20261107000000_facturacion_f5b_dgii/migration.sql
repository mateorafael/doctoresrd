-- AlterTable
ALTER TABLE "fact_fiscal_docs" ADD COLUMN     "releasedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "fact_fiscal_mails" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pendiente',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "providerId" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fact_fiscal_mails_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fact_fiscal_mails_status_nextAttemptAt_idx" ON "fact_fiscal_mails"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "fact_fiscal_mails_docId_idx" ON "fact_fiscal_mails"("docId");

-- AddForeignKey
ALTER TABLE "fact_fiscal_mails" ADD CONSTRAINT "fact_fiscal_mails_docId_fkey" FOREIGN KEY ("docId") REFERENCES "fact_fiscal_docs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

UPDATE "fact_fiscal_docs" SET "releasedAt" = "createdAt" WHERE "releasedAt" IS NULL;
