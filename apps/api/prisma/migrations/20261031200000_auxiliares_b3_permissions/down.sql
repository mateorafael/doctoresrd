-- Auxiliares B3 rollback. WARNING: drops permission grants/history and access requests.
DROP TABLE IF EXISTS "staff_access_requests";
DROP TABLE IF EXISTS "staff_permission_grants";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261031200000_auxiliares_b3_permissions';
