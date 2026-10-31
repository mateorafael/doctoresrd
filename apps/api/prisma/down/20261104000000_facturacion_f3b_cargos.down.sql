DROP TABLE IF EXISTS "fact_charges";
DROP FUNCTION IF EXISTS fact_charges_immutable();
ALTER TABLE "fact_encounters" DROP COLUMN IF EXISTS "confirmedAt", DROP COLUMN IF EXISTS "confirmedBy";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261104000000_facturacion_f3b_cargos';
