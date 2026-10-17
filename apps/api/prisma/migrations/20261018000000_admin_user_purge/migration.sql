-- Admin "Eliminar usuario completamente": the append-only guards stay in force for
-- every normal statement. The ONLY exception is a transaction that first runs
--   SELECT set_config('app.user_purge', 'on', true)
-- (transaction-local: it vanishes at COMMIT / ROLLBACK). The API sets it solely
-- inside the admin purge transaction, after the deletion was audit-logged.

CREATE OR REPLACE FUNCTION access_logs_append_only() RETURNS trigger AS $$
BEGIN
  IF current_setting('app.user_purge', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'access_logs is append-only (% not allowed)', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION record_attachments_append_only() RETURNS trigger AS $$
BEGIN
  IF current_setting('app.user_purge', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'record_attachments is append-only (% not allowed)', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION patient_tag_changes_append_only() RETURNS trigger AS $$
BEGIN
  IF current_setting('app.user_purge', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'patient_tag_changes is append-only (% not allowed)', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION facility_alerts_guard() RETURNS trigger AS $$
BEGIN
  IF current_setting('app.user_purge', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'facility_alerts rows cannot be deleted';
  END IF;
  IF OLD."readAt" IS NULL
     AND NEW."readAt" IS NOT NULL
     AND (to_jsonb(NEW) - 'readAt') = (to_jsonb(OLD) - 'readAt') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'facility_alerts: only readAt can be set, once';
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION medical_record_entries_append_only() RETURNS trigger AS $$
BEGIN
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
$$ LANGUAGE plpgsql;
