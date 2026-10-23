-- Doctor-to-doctor patient referrals.
CREATE TABLE "referrals" (
    "id" TEXT NOT NULL,
    "fromDoctorId" TEXT NOT NULL,
    "toDoctorId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "signaturePng" BYTEA NOT NULL,
    "signerName" TEXT NOT NULL,
    "signerExequatur" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "referrals_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "referrals_toDoctorId_createdAt_idx" ON "referrals"("toDoctorId", "createdAt");
CREATE INDEX "referrals_fromDoctorId_createdAt_idx" ON "referrals"("fromDoctorId", "createdAt");
CREATE INDEX "referrals_patientId_idx" ON "referrals"("patientId");
