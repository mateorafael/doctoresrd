-- CreateTable
CREATE TABLE "dispense_quantities" (
    "id" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "medIndex" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "facilityId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dispense_quantities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fact_billing_entities" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "ownerType" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "chainKey" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "rnc" TEXT,
    "cedula" TEXT,
    "licenseNumber" TEXT,
    "address" TEXT,
    "phone" TEXT,
    "logoMime" TEXT,
    "logo" BYTEA,
    "stampMime" TEXT,
    "stamp" BYTEA,
    "settings" JSONB NOT NULL DEFAULT '{}',
    "nextNumber" INTEGER NOT NULL DEFAULT 1,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fact_billing_entities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fact_provider_codes" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "arsId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fact_provider_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fact_patient_insurances" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "arsId" TEXT NOT NULL,
    "arsName" TEXT NOT NULL,
    "plan" TEXT,
    "affiliateNumber" TEXT,
    "validFrom" TIMESTAMP(3),
    "validTo" TIMESTAMP(3),
    "priority" INTEGER NOT NULL DEFAULT 1,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fact_patient_insurances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fact_encounters" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "patientId" TEXT NOT NULL,
    "professionalId" TEXT NOT NULL,
    "serviceDate" TIMESTAMP(3) NOT NULL,
    "type" TEXT NOT NULL,
    "sourceKind" TEXT NOT NULL,
    "sourceEntryId" TEXT NOT NULL,
    "dxPrimary" TEXT,
    "dxSecondary" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'sin_facturar',
    "insuranceId" TEXT,
    "arsId" TEXT,
    "plan" TEXT,
    "authorizationStatus" TEXT NOT NULL DEFAULT 'pendiente',
    "authorizationNumber" TEXT,
    "notes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "backfilled" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fact_encounters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fact_encounter_lines" (
    "id" TEXT NOT NULL,
    "encounterId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "quantityRecorded" BOOLEAN NOT NULL DEFAULT true,
    "serviceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fact_encounter_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fact_icd10_codes" (
    "code" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fact_icd10_codes_pkey" PRIMARY KEY ("code")
);

-- CreateIndex
CREATE UNIQUE INDEX "dispense_quantities_entryId_medIndex_key" ON "dispense_quantities"("entryId", "medIndex");

-- CreateIndex
CREATE UNIQUE INDEX "fact_billing_entities_chainKey_key" ON "fact_billing_entities"("chainKey");

-- CreateIndex
CREATE UNIQUE INDEX "fact_billing_entities_ownerType_ownerId_key" ON "fact_billing_entities"("ownerType", "ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "fact_provider_codes_entityId_arsId_key" ON "fact_provider_codes"("entityId", "arsId");

-- CreateIndex
CREATE INDEX "fact_patient_insurances_patientId_idx" ON "fact_patient_insurances"("patientId");

-- CreateIndex
CREATE INDEX "fact_encounters_entityId_serviceDate_idx" ON "fact_encounters"("entityId", "serviceDate");

-- CreateIndex
CREATE INDEX "fact_encounters_patientId_idx" ON "fact_encounters"("patientId");

-- CreateIndex
CREATE UNIQUE INDEX "fact_encounters_entityId_number_key" ON "fact_encounters"("entityId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "fact_encounters_sourceKind_sourceEntryId_entityId_key" ON "fact_encounters"("sourceKind", "sourceEntryId", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "fact_encounter_lines_encounterId_position_key" ON "fact_encounter_lines"("encounterId", "position");

-- AddForeignKey
ALTER TABLE "fact_encounter_lines" ADD CONSTRAINT "fact_encounter_lines_encounterId_fkey" FOREIGN KEY ("encounterId") REFERENCES "fact_encounters"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- dispense_quantities is append-only (clinical evidence of what was dispensed).
CREATE OR REPLACE FUNCTION dispense_quantities_append_only() RETURNS trigger AS $$
BEGIN
  IF current_setting('app.user_purge', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'dispense_quantities is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER dispense_quantities_no_update_delete
  BEFORE UPDATE OR DELETE ON "dispense_quantities"
  FOR EACH ROW EXECUTE FUNCTION dispense_quantities_append_only();
