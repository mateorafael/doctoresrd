DROP TABLE IF EXISTS "inst_user_legal";
DROP INDEX IF EXISTS "inst_users_inviteTokenHash_key";
ALTER TABLE "inst_users" DROP COLUMN IF EXISTS "inviteTokenHash", DROP COLUMN IF EXISTS "inviteExpiresAt", DROP COLUMN IF EXISTS "invitedBy";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261113000000_instituciones_f4_usuarios';
