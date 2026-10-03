-- EMR phase 1: patient / pharmacy / laboratory accounts, access log, phase-2 record tables.
-- CreateEnum
CREATE TYPE "FacilityKind" AS ENUM ('pharmacy', 'laboratory');

-- CreateEnum
CREATE TYPE "RecordEntryType" AS ENUM ('lab_result', 'medical_procedure', 'dental_procedure', 'prescription', 'vaccination', 'note');

-- AlterTable
ALTER TABLE "reviews" ADD COLUMN     "patientId" TEXT;

-- AlterTable
ALTER TABLE "password_reset_tokens" ADD COLUMN     "accountId" TEXT,
ADD COLUMN     "accountType" TEXT NOT NULL DEFAULT 'doctor',
ALTER COLUMN "doctorId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "media_assets" ADD COLUMN     "ownerId" TEXT,
ADD COLUMN     "ownerType" TEXT NOT NULL DEFAULT 'doctor',
ALTER COLUMN "doctorId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "patients" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "cedula" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "birthDate" DATE,
    "photoUrl" TEXT,
    "bloodType" TEXT,
    "medicalConditions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "patients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "facilities" (
    "id" TEXT NOT NULL,
    "kind" "FacilityKind" NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "rnc" TEXT,
    "address" TEXT NOT NULL,
    "city" TEXT,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "phone" TEXT NOT NULL,
    "licenseNumber" TEXT,
    "verificationStatus" TEXT NOT NULL DEFAULT 'none',
    "photoUrl" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "subscriptionStatus" TEXT NOT NULL DEFAULT 'none',
    "subscriptionRenewsAt" TIMESTAMP(3),
    "subscriptionCancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "paymentGraceUntil" TIMESTAMP(3),
    "stripeCustomerId" TEXT,
    "stripeSubscriptionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "facilities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "access_logs" (
    "id" TEXT NOT NULL,
    "actorType" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "patientId" TEXT,
    "action" TEXT NOT NULL,
    "entity" TEXT,
    "ipHash" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "access_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "medical_record_entries" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "type" "RecordEntryType" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "authorType" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "signedByName" TEXT NOT NULL,
    "signedByCredential" TEXT,
    "institution" TEXT,
    "data" JSONB NOT NULL DEFAULT '{}',
    "amendsEntryId" TEXT,
    "fulfilledAt" TIMESTAMP(3),
    "fulfilledByFacilityId" TEXT,
    "fulfilledByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "medical_record_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "record_attachments" (
    "id" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "data" BYTEA,
    "storageKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "record_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "patients_email_key" ON "patients"("email");

-- CreateIndex
CREATE UNIQUE INDEX "patients_cedula_key" ON "patients"("cedula");

-- CreateIndex
CREATE UNIQUE INDEX "facilities_stripeCustomerId_key" ON "facilities"("stripeCustomerId");

-- CreateIndex
CREATE UNIQUE INDEX "facilities_stripeSubscriptionId_key" ON "facilities"("stripeSubscriptionId");

-- CreateIndex
CREATE INDEX "facilities_kind_idx" ON "facilities"("kind");

-- CreateIndex
CREATE INDEX "facilities_subscriptionStatus_idx" ON "facilities"("subscriptionStatus");

-- CreateIndex
CREATE UNIQUE INDEX "facilities_kind_email_key" ON "facilities"("kind", "email");

-- CreateIndex
CREATE INDEX "access_logs_patientId_createdAt_idx" ON "access_logs"("patientId", "createdAt");

-- CreateIndex
CREATE INDEX "access_logs_actorType_actorId_createdAt_idx" ON "access_logs"("actorType", "actorId", "createdAt");

-- CreateIndex
CREATE INDEX "access_logs_createdAt_idx" ON "access_logs"("createdAt");

-- CreateIndex
CREATE INDEX "medical_record_entries_patientId_occurredAt_idx" ON "medical_record_entries"("patientId", "occurredAt");

-- CreateIndex
CREATE INDEX "medical_record_entries_patientId_type_idx" ON "medical_record_entries"("patientId", "type");

-- CreateIndex
CREATE INDEX "medical_record_entries_authorType_authorId_idx" ON "medical_record_entries"("authorType", "authorId");

-- CreateIndex
CREATE INDEX "record_attachments_entryId_idx" ON "record_attachments"("entryId");

-- CreateIndex
CREATE INDEX "reviews_patientId_idx" ON "reviews"("patientId");

-- CreateIndex
CREATE INDEX "password_reset_tokens_accountType_accountId_idx" ON "password_reset_tokens"("accountType", "accountId");

-- CreateIndex
CREATE INDEX "media_assets_ownerType_ownerId_kind_idx" ON "media_assets"("ownerType", "ownerId", "kind");

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medical_record_entries" ADD CONSTRAINT "medical_record_entries_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "record_attachments" ADD CONSTRAINT "record_attachments_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "medical_record_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Access log is append-only: no UPDATE / DELETE, ever (audit trail).
CREATE OR REPLACE FUNCTION access_logs_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'access_logs is append-only (% not allowed)', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER access_logs_no_update_delete
  BEFORE UPDATE OR DELETE ON "access_logs"
  FOR EACH ROW EXECUTE FUNCTION access_logs_append_only();

-- Cédula must be stored normalized (11 digits).
ALTER TABLE "patients" ADD CONSTRAINT "patients_cedula_format" CHECK ("cedula" ~ '^[0-9]{11}$');
