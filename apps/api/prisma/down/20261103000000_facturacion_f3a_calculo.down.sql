ALTER TABLE "fact_encounter_lines" DROP COLUMN IF EXISTS "manualCopayCents", DROP COLUMN IF EXISTS "manualCoverageBp", DROP COLUMN IF EXISTS "manualPriceCents", DROP COLUMN IF EXISTS "manualReason";
ALTER TABLE "fact_encounters" DROP COLUMN IF EXISTS "billAs";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261103000000_facturacion_f3a_calculo';
