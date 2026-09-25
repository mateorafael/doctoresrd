-- Item 20: one DoctoresRD plan (RD$500/month or RD$5,400/year) that includes the
-- exequátur verification. Additive only; existing verification columns/records stay.

ALTER TABLE "doctors" ADD COLUMN IF NOT EXISTS "planInterval" TEXT;
ALTER TABLE "doctors" ADD COLUMN IF NOT EXISTS "subscriptionRenewsAt" TIMESTAMP(3);
ALTER TABLE "doctors" ADD COLUMN IF NOT EXISTS "subscriptionCancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "doctors" ADD COLUMN IF NOT EXISTS "paymentGraceUntil" TIMESTAMP(3);

-- Doctors already on the old monthly subscription keep it as the monthly plan.
UPDATE "doctors" SET "planInterval" = 'monthly'
WHERE "planInterval" IS NULL AND "subscriptionStatus" IN ('active', 'past_due');
