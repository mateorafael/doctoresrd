-- Revierte 20261109000000_facturacion_f7_reportes
DROP TABLE IF EXISTS "fact_monthly_reports";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261109000000_facturacion_f7_reportes';
