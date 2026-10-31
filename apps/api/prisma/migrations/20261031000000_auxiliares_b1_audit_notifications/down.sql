-- Reverses 20261031000000_auxiliares_b1_audit_notifications (migration role only):
--   psql "$MIGRATE_DATABASE_URL" -f down.sql
-- WARNING: drops the B1 audit trail and notifications. Back them up first if the flag was ever on.
DROP TRIGGER IF EXISTS audit_events_no_truncate ON "audit_events";
DROP TRIGGER IF EXISTS audit_events_no_update_delete ON "audit_events";
DROP TABLE IF EXISTS "audit_events";
DROP FUNCTION IF EXISTS audit_events_append_only();
DROP TABLE IF EXISTS "notifications";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261031000000_auxiliares_b1_audit_notifications';
