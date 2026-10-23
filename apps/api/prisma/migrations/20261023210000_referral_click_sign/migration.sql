-- Click-to-sign referrals: no drawn image; snapshot specialty + signing time.
ALTER TABLE "referrals" ALTER COLUMN "signaturePng" DROP NOT NULL;
ALTER TABLE "referrals" ADD COLUMN "signerSpecialty" TEXT;
ALTER TABLE "referrals" ADD COLUMN "signedAt" TIMESTAMP(3);
