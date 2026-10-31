DROP INDEX IF EXISTS "inst_institutions_status_city_idx";
ALTER TABLE "inst_sites" DROP COLUMN IF EXISTS "lat", DROP COLUMN IF EXISTS "lng";
ALTER TABLE "inst_institutions" DROP COLUMN IF EXISTS "description", DROP COLUMN IF EXISTS "hours", DROP COLUMN IF EXISTS "photos", DROP COLUMN IF EXISTS "services", DROP COLUMN IF EXISTS "insurers";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261112000000_instituciones_f3_perfil_publico';
