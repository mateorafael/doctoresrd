-- Reverso de la Fase 1 de Facturación (no toca tablas clínicas existentes).
DROP TABLE IF EXISTS "fact_encounter_lines";
DROP TABLE IF EXISTS "fact_encounters";
DROP TABLE IF EXISTS "fact_patient_insurances";
DROP TABLE IF EXISTS "fact_provider_codes";
DROP TABLE IF EXISTS "fact_billing_entities";
DROP TABLE IF EXISTS "fact_icd10_codes";
DROP TABLE IF EXISTS "dispense_quantities";
DROP FUNCTION IF EXISTS dispense_quantities_append_only();
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261101000000_facturacion_f1_encuentros';
