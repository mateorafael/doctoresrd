-- AlterTable
ALTER TABLE "doctors" ADD COLUMN IF NOT EXISTS "exequaturNumber" TEXT;
ALTER TABLE "doctors" ADD COLUMN IF NOT EXISTS "exequaturSpecialtyId" TEXT;
ALTER TABLE "doctors" ADD COLUMN IF NOT EXISTS "verificationStatus" TEXT NOT NULL DEFAULT 'none';
ALTER TABLE "doctors" ADD COLUMN IF NOT EXISTS "licenseVerifiedUntil" TIMESTAMP(3);
ALTER TABLE "doctors" ADD COLUMN IF NOT EXISTS "subscriptionStatus" TEXT NOT NULL DEFAULT 'none';

-- CreateIndex
CREATE INDEX IF NOT EXISTS "doctors_verificationStatus_idx" ON "doctors"("verificationStatus");
CREATE INDEX IF NOT EXISTS "doctors_subscriptionStatus_idx" ON "doctors"("subscriptionStatus");
