-- Doctor-created "no reclamado" patient profiles + claim/recovery codes.
-- AlterTable
ALTER TABLE "patients" ADD COLUMN     "claimedAt" TIMESTAMP(3),
ADD COLUMN     "createdByDoctorId" TEXT,
ADD COLUMN     "recoveryCodeCreatedAt" TIMESTAMP(3),
ADD COLUMN     "recoveryCodeCreatedBy" TEXT,
ADD COLUMN     "recoveryCodeExpiresAt" TIMESTAMP(3),
ADD COLUMN     "recoveryCodeHash" TEXT,
ADD COLUMN     "sessionVersion" INTEGER NOT NULL DEFAULT 0,
ALTER COLUMN "email" DROP NOT NULL,
ALTER COLUMN "passwordHash" DROP NOT NULL;

