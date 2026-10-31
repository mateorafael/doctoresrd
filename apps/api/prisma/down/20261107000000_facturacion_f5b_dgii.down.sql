DROP TABLE IF EXISTS "fact_fiscal_mails";
ALTER TABLE "fact_fiscal_docs" DROP COLUMN IF EXISTS "releasedAt";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261107000000_facturacion_f5b_dgii';
