-- Patient header tags: append-only change history (doctors add / remove).
CREATE TABLE "patient_tag_changes" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "tag" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "doctorId" TEXT NOT NULL,
    "doctorName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_tag_changes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "patient_tag_changes_patientId_createdAt_idx" ON "patient_tag_changes"("patientId", "createdAt");

-- Append-only: history rows are never changed or deleted.
CREATE OR REPLACE FUNCTION patient_tag_changes_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'patient_tag_changes is append-only (% not allowed)', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER patient_tag_changes_guard
  BEFORE UPDATE OR DELETE ON "patient_tag_changes"
  FOR EACH ROW EXECUTE FUNCTION patient_tag_changes_append_only();
