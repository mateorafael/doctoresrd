-- Lab orders: when a laboratory marks one "Procesada" it may leave a link to its own
-- results portal (https) plus an access code / note (encrypted by the API, enc:f1:).
-- No result files are stored. These columns are set only together with the one-time
-- fulfilment and never changed afterwards.
ALTER TABLE "medical_record_entries" ADD COLUMN "resultsUrl" TEXT;
ALTER TABLE "medical_record_entries" ADD COLUMN "resultsAccessCode" TEXT;
ALTER TABLE "medical_record_entries" ADD COLUMN "resultsNote" TEXT;

CREATE OR REPLACE FUNCTION public.medical_record_entries_append_only()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' AND current_setting('app.field_crypto', true) = 'on'
     AND (to_jsonb(NEW) - 'body' - 'data' - 'resultsAccessCode' - 'resultsNote') = (to_jsonb(OLD) - 'body' - 'data' - 'resultsAccessCode' - 'resultsNote') THEN
    RETURN NEW;
  END IF;
  IF current_setting('app.user_purge', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'medical_record_entries is append-only (DELETE not allowed)';
  END IF;
  IF OLD."fulfilledAt" IS NULL
     AND NEW."fulfilledAt" IS NOT NULL
     AND NEW."fulfilledByFacilityId" IS NOT NULL
     AND NEW."fulfilledByName" IS NOT NULL
     AND OLD."type"::text IN ('prescription', 'lab_order')
     AND OLD."resultsUrl" IS NULL AND OLD."resultsAccessCode" IS NULL AND OLD."resultsNote" IS NULL
     AND (OLD."type"::text = 'lab_order' OR (NEW."resultsUrl" IS NULL AND NEW."resultsAccessCode" IS NULL AND NEW."resultsNote" IS NULL))
     AND (to_jsonb(NEW) - 'fulfilledAt' - 'fulfilledByFacilityId' - 'fulfilledByName' - 'resultsUrl' - 'resultsAccessCode' - 'resultsNote')
       = (to_jsonb(OLD) - 'fulfilledAt' - 'fulfilledByFacilityId' - 'fulfilledByName' - 'resultsUrl' - 'resultsAccessCode' - 'resultsNote') THEN
    IF EXISTS (SELECT 1 FROM "medical_record_entries" WHERE "amendsEntryId" = OLD."id") THEN
      RAISE EXCEPTION 'entry was corrected and cannot be fulfilled';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'medical_record_entries is append-only (UPDATE not allowed)';
END;
$function$;
