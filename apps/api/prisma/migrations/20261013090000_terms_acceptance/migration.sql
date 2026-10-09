-- Términos de uso + Política de privacidad: accepted version and timestamp per account.
ALTER TABLE "doctors" ADD COLUMN "termsVersion" TEXT;
ALTER TABLE "doctors" ADD COLUMN "termsAcceptedAt" TIMESTAMP(3);
ALTER TABLE "patients" ADD COLUMN "termsVersion" TEXT;
ALTER TABLE "patients" ADD COLUMN "termsAcceptedAt" TIMESTAMP(3);
ALTER TABLE "facilities" ADD COLUMN "termsVersion" TEXT;
ALTER TABLE "facilities" ADD COLUMN "termsAcceptedAt" TIMESTAMP(3);
