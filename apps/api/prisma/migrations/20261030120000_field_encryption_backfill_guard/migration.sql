-- Field encryption backfill (src/scripts/encryptFields.ts): allow an UPDATE on the
-- append-only tables only when app.field_crypto='on' (set per transaction by the
-- script) AND nothing but the encrypted columns changes.

CREATE OR REPLACE FUNCTION public.medical_record_entries_append_only()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' AND current_setting('app.field_crypto', true) = 'on'
     AND (to_jsonb(NEW) - 'body' - 'data') = (to_jsonb(OLD) - 'body' - 'data') THEN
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
     AND (to_jsonb(NEW) - 'fulfilledAt' - 'fulfilledByFacilityId' - 'fulfilledByName')
       = (to_jsonb(OLD) - 'fulfilledAt' - 'fulfilledByFacilityId' - 'fulfilledByName') THEN
    IF EXISTS (SELECT 1 FROM "medical_record_entries" WHERE "amendsEntryId" = OLD."id") THEN
      RAISE EXCEPTION 'entry was corrected and cannot be fulfilled';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'medical_record_entries is append-only (UPDATE not allowed)';
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_attachments_append_only()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' AND current_setting('app.field_crypto', true) = 'on'
     AND (to_jsonb(NEW) - 'data') = (to_jsonb(OLD) - 'data') THEN
    RETURN NEW;
  END IF;
  IF current_setting('app.user_purge', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'record_attachments is append-only (% not allowed)', TG_OP;
END;
$function$;
