DROP TABLE IF EXISTS "inst_claim_grants";
DROP TABLE IF EXISTS "inst_encounter_links";
ALTER TABLE "inst_affiliations" DROP COLUMN IF EXISTS "agendaAccess";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261114000000_instituciones_f5_operacion';
