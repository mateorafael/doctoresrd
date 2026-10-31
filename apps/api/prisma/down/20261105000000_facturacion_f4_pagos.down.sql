DROP TABLE IF EXISTS "fact_glosa_events";
DROP TABLE IF EXISTS "fact_glosas";
DROP TABLE IF EXISTS "fact_payments";
ALTER TABLE "fact_encounters" DROP COLUMN IF EXISTS "arsSentAt", DROP COLUMN IF EXISTS "arsSentChannel", DROP COLUMN IF EXISTS "arsSentReference";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261105000000_facturacion_f4_pagos';
