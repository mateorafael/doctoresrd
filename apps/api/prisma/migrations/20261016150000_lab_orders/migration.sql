-- Lab orders (órdenes de laboratorio): doctors create them, laboratories mark them
-- "Procesada" ONCE (reusing the fulfilled* columns, like a pharmacy dispensing a receta).
ALTER TYPE "RecordEntryType" ADD VALUE IF NOT EXISTS 'lab_order';

-- The only change ever allowed on an entry stays "fulfilled once, never corrected":
-- now for prescriptions AND lab orders. (The type is compared as text so this
-- migration never has to use the new enum value inside its own transaction.)
CREATE OR REPLACE FUNCTION medical_record_entries_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'medical_record_entries is append-only (DELETE not allowed)';
  END IF;
  IF OLD."fulfilledAt" IS NULL
     AND NEW."fulfilledAt" IS NOT NULL
     AND NEW."fulfilledByFacilityId" IS NOT NULL
     AND NEW."fulfilledByName" IS NOT NULL
     AND OLD."type"::text IN ('prescription', 'lab_order')
     AND (to_jsonb(NEW) - 'fulfilledAt' - 'fulfilledByFacilityId' - 'fulfilledByName')
       = (to_jsonb(OLD) - 'fulfilledAt' - 'fulfilledByFacilityId' - 'fulfilledByName') THEN
    IF EXISTS (SELECT 1 FROM "medical_record_entries" WHERE "amendsEntryId" = OLD."id") THEN
      RAISE EXCEPTION 'entry was corrected and cannot be fulfilled';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'medical_record_entries is append-only (UPDATE not allowed)';
END;
$$ LANGUAGE plpgsql;
