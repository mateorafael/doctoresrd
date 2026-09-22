-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('pending', 'approved', 'rejected');

-- AlterTable: existing public reviews become approved; new default is pending
ALTER TABLE "reviews" ADD COLUMN "status" "ReviewStatus" NOT NULL DEFAULT 'approved';

UPDATE "reviews" SET "status" = 'rejected' WHERE "hidden" = true;
UPDATE "reviews" SET "status" = 'approved' WHERE "hidden" = false;

ALTER TABLE "reviews" ALTER COLUMN "status" SET DEFAULT 'pending';

-- CreateIndex
CREATE INDEX "reviews_doctorId_status_idx" ON "reviews"("doctorId", "status");
CREATE INDEX "reviews_status_idx" ON "reviews"("status");

-- Anti-abuse: hashed submitter IP (never returned to SPA)
ALTER TABLE "reviews" ADD COLUMN IF NOT EXISTS "submitterIpHash" TEXT;
ALTER TABLE "reviews" ADD COLUMN IF NOT EXISTS "submitterFingerprint" TEXT;
