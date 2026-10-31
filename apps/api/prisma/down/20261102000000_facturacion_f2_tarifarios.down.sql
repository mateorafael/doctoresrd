-- Reverses 20261102000000_facturacion_f2_tarifarios
DROP TABLE IF EXISTS "fact_tariff_items";
DROP TABLE IF EXISTS "fact_tariff_versions";
DROP TABLE IF EXISTS "fact_tariff_imports";
DROP TABLE IF EXISTS "fact_ars_mappings";
DROP TABLE IF EXISTS "fact_match_memory";
DROP TABLE IF EXISTS "fact_header_synonyms";
DROP TABLE IF EXISTS "fact_services";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261102000000_facturacion_f2_tarifarios';
