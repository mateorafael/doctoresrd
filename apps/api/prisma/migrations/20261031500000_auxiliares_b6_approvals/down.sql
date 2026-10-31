-- Auxiliares B6 rollback. WARNING: drops pending/resolved approval requests.
-- Grants created with mode 'con_aprobacion' stay (column existed since B3) and B5 code treats them as not held.
DROP TABLE IF EXISTS "staff_action_requests";
DROP FUNCTION IF EXISTS drd_action_request_guard();
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261031500000_auxiliares_b6_approvals';
