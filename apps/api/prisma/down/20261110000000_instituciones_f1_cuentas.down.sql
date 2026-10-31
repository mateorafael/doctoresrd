-- Revierte 20261110000000_instituciones_f1_cuentas (sin FK desde tablas existentes)
DROP TABLE IF EXISTS "inst_sessions";
DROP TABLE IF EXISTS "inst_users";
DROP TABLE IF EXISTS "inst_departments";
DROP TABLE IF EXISTS "inst_sites";
DROP TABLE IF EXISTS "inst_institutions";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261110000000_instituciones_f1_cuentas';
