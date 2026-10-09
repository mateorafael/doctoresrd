-- "Mis citas": bookings made by a logged-in patient are linked to the account.
ALTER TABLE "bookings" ADD COLUMN "patientId" TEXT;
ALTER TABLE "bookings" ADD COLUMN "cancelledBy" TEXT;
CREATE INDEX "bookings_patientId_idx" ON "bookings"("patientId");
