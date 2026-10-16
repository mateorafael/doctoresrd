-- Dependientes (menores de 18): guardian links; a dependent may have no cédula yet.
ALTER TABLE "patients" ALTER COLUMN "cedula" DROP NOT NULL;
ALTER TABLE "patients" ADD COLUMN "isDependent" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "patients" ADD COLUMN "guardianPatientId" TEXT;
ALTER TABLE "patients" ADD COLUMN "guardianDoctorId" TEXT;
CREATE INDEX "patients_guardianPatientId_idx" ON "patients"("guardianPatientId");
