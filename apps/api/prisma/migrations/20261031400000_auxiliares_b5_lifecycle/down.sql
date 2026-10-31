-- Auxiliares B5 rollback.
ALTER TABLE "staff_users" DROP COLUMN IF EXISTS "anonymizedAt", DROP COLUMN IF EXISTS "deactivatedAt";
