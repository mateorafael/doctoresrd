-- Cédula given by the patient at booking (digits only; tutor's when cedulaIsGuardian).
ALTER TABLE "bookings" ADD COLUMN "cedula" TEXT;
ALTER TABLE "bookings" ADD COLUMN "cedulaIsGuardian" BOOLEAN NOT NULL DEFAULT false;
