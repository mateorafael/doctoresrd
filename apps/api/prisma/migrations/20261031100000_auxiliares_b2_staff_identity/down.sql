-- Reverses 20261031100000_auxiliares_b2_staff_identity (migration role only):
--   psql "$MIGRATE_DATABASE_URL" -f down.sql
-- WARNING: drops staff accounts, sessions and legal acceptances. Back them up first if the flag was ever on.
DROP TABLE IF EXISTS "staff_entity_settings";
DROP TABLE IF EXISTS "staff_legal_acceptances";
DROP TABLE IF EXISTS "staff_sessions";
DROP TABLE IF EXISTS "staff_tokens";
DROP TABLE IF EXISTS "staff_memberships";
DROP TABLE IF EXISTS "staff_users";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261031100000_auxiliares_b2_staff_identity';
