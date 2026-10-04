-- AlterTable
ALTER TABLE "facilities" ADD COLUMN     "licenseVerifiedUntil" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "facility_alerts" (
    "id" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "patientName" TEXT NOT NULL,
    "patientCedulaMasked" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "correctionEntryId" TEXT NOT NULL,
    "originalTitle" TEXT NOT NULL,
    "correctionTitle" TEXT NOT NULL,
    "doctorName" TEXT NOT NULL,
    "dispensedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),

    CONSTRAINT "facility_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "facility_alerts_facilityId_createdAt_idx" ON "facility_alerts"("facilityId", "createdAt");

-- AddForeignKey
ALTER TABLE "facility_alerts" ADD CONSTRAINT "facility_alerts_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "medical_record_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "facility_alerts" ADD CONSTRAINT "facility_alerts_correctionEntryId_fkey" FOREIGN KEY ("correctionEntryId") REFERENCES "medical_record_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- EMR phase 4: a dispensed prescription CAN now be corrected. The correction
-- voids it ("Anulada"): the original stays untouched (append-only) and the new
-- entry is the one to dispense; the dispensing pharmacy gets a facility_alerts
-- row in the same transaction. The amendment INSERT still locks the original
-- row (FOR UPDATE) so a concurrent dispense and a correction serialize: the
-- dispense trigger refuses an already-corrected receta, and a correction that
-- lands after a dispense voids it (alert written by the app in the same tx).
CREATE OR REPLACE FUNCTION medical_record_entries_amend_check() RETURNS trigger AS $$
DECLARE
  orig RECORD;
BEGIN
  IF NEW."amendsEntryId" IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT "id" INTO orig FROM "medical_record_entries" WHERE "id" = NEW."amendsEntryId" FOR UPDATE;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- facility_alerts: only "mark as read" (readAt NULL → a timestamp) is allowed.
CREATE OR REPLACE FUNCTION facility_alerts_guard() RETURNS trigger AS $$
BEGIN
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

CREATE TRIGGER facility_alerts_guard
  BEFORE UPDATE OR DELETE ON "facility_alerts"
  FOR EACH ROW EXECUTE FUNCTION facility_alerts_guard();
