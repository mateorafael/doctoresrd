-- AlterTable
ALTER TABLE "facilities" ADD COLUMN     "registroMercantil" TEXT,
ADD COLUMN     "verificationNote" TEXT,
ADD COLUMN     "verifiedAt" TIMESTAMP(3),
ADD COLUMN     "verifiedBy" TEXT;

-- AlterTable
ALTER TABLE "patients" ADD COLUMN     "continuousMedications" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateIndex
CREATE INDEX "facilities_verificationStatus_idx" ON "facilities"("verificationStatus");

-- CreateIndex
CREATE INDEX "medical_record_entries_fulfilledByFacilityId_idx" ON "medical_record_entries"("fulfilledByFacilityId");


-- Legacy facility rows (phase 1, no admin review yet) start unverified.
UPDATE "facilities" SET "verificationStatus" = 'pending' WHERE "verificationStatus" = 'none';

-- EMR phase 3: dispensing ("Despachada por …") is the ONLY change ever allowed
-- on a record entry: once, on a prescription that was never corrected, and only
-- the fulfilled* columns. Concurrency: the UPDATE locks the row; an amendment
-- INSERT locks the same row (FOR UPDATE below), so fulfil and amend serialize
-- and each re-checks the committed state of the other.
CREATE OR REPLACE FUNCTION medical_record_entries_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'medical_record_entries is append-only (DELETE not allowed)';
  END IF;
  IF OLD."fulfilledAt" IS NULL
     AND NEW."fulfilledAt" IS NOT NULL
     AND NEW."fulfilledByFacilityId" IS NOT NULL
     AND NEW."fulfilledByName" IS NOT NULL
     AND OLD."type" = 'prescription'
     AND (to_jsonb(NEW) - 'fulfilledAt' - 'fulfilledByFacilityId' - 'fulfilledByName')
       = (to_jsonb(OLD) - 'fulfilledAt' - 'fulfilledByFacilityId' - 'fulfilledByName') THEN
    IF EXISTS (SELECT 1 FROM "medical_record_entries" WHERE "amendsEntryId" = OLD."id") THEN
      RAISE EXCEPTION 'prescription was corrected and cannot be dispensed';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'medical_record_entries is append-only (UPDATE not allowed)';
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION medical_record_entries_amend_check() RETURNS trigger AS $$
DECLARE
  orig RECORD;
BEGIN
  IF NEW."amendsEntryId" IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT "fulfilledAt", "type" INTO orig FROM "medical_record_entries" WHERE "id" = NEW."amendsEntryId" FOR UPDATE;
  IF orig."fulfilledAt" IS NOT NULL THEN
    RAISE EXCEPTION 'a dispensed prescription cannot be corrected';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER medical_record_entries_amend_check
  BEFORE INSERT ON "medical_record_entries"
  FOR EACH ROW EXECUTE FUNCTION medical_record_entries_amend_check();
