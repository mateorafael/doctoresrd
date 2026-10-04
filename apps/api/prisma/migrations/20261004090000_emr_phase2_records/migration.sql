-- AlterTable
ALTER TABLE "patients" ADD COLUMN     "allergies" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "bioUpdatedAt" TIMESTAMP(3),
ADD COLUMN     "bioUpdatedByName" TEXT;

-- CreateIndex
CREATE INDEX "medical_record_entries_amendsEntryId_idx" ON "medical_record_entries"("amendsEntryId");


-- EMR phase 2: the medical record is append-only. Corrections are new entries
-- (amendsEntryId); nothing is ever edited or deleted.
CREATE OR REPLACE FUNCTION medical_record_entries_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'medical_record_entries is append-only (DELETE not allowed)';
  END IF;
  -- Only exception (phase 3): a prescription is marked dispensed ONCE.
  IF OLD."fulfilledAt" IS NULL
     AND NEW."fulfilledAt" IS NOT NULL
     AND OLD."type" = 'prescription'
     AND (to_jsonb(NEW) - 'fulfilledAt' - 'fulfilledByFacilityId' - 'fulfilledByName')
       = (to_jsonb(OLD) - 'fulfilledAt' - 'fulfilledByFacilityId' - 'fulfilledByName') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'medical_record_entries is append-only (UPDATE not allowed)';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER medical_record_entries_no_update_delete
  BEFORE UPDATE OR DELETE ON "medical_record_entries"
  FOR EACH ROW EXECUTE FUNCTION medical_record_entries_append_only();

CREATE OR REPLACE FUNCTION record_attachments_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'record_attachments is append-only (% not allowed)', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER record_attachments_no_update_delete
  BEFORE UPDATE OR DELETE ON "record_attachments"
  FOR EACH ROW EXECUTE FUNCTION record_attachments_append_only();

-- Corrections must point at an entry of the same patient (checked in the API
-- too); a real FK keeps the chain intact.
ALTER TABLE "medical_record_entries"
  ADD CONSTRAINT "medical_record_entries_amendsEntryId_fkey"
  FOREIGN KEY ("amendsEntryId") REFERENCES "medical_record_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
