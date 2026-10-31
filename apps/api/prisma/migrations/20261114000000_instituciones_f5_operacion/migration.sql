ALTER TABLE "inst_affiliations" ADD COLUMN "agendaAccess" TEXT NOT NULL DEFAULT 'none';
CREATE TABLE "inst_encounter_links" (
  "id" TEXT NOT NULL,
  "institutionId" TEXT NOT NULL,
  "doctorId" TEXT NOT NULL,
  "encounterId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "inst_encounter_links_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "inst_encounter_links_encounterId_key" ON "inst_encounter_links"("encounterId");
CREATE INDEX "inst_encounter_links_institutionId_doctorId_idx" ON "inst_encounter_links"("institutionId", "doctorId");
CREATE TABLE "inst_claim_grants" (
  "id" TEXT NOT NULL,
  "institutionId" TEXT NOT NULL,
  "doctorId" TEXT NOT NULL,
  "instUserId" TEXT NOT NULL,
  "termsVersion" TEXT NOT NULL,
  "termsHash" TEXT NOT NULL,
  "ipHash" TEXT,
  "userAgent" TEXT,
  "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMP(3),
  "revokedBy" TEXT,
  CONSTRAINT "inst_claim_grants_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "inst_claim_grants_instUserId_doctorId_institutionId_idx" ON "inst_claim_grants"("instUserId", "doctorId", "institutionId");
CREATE INDEX "inst_claim_grants_doctorId_institutionId_idx" ON "inst_claim_grants"("doctorId", "institutionId");
-- Una sola autorización vigente por médico + institución + usuario
CREATE UNIQUE INDEX "inst_claim_grants_one_active" ON "inst_claim_grants"("institutionId", "doctorId", "instUserId") WHERE "revokedAt" IS NULL;
