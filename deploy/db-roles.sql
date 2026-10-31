-- Least-privilege runtime role for the API (docs/db-access.md).
-- Run ONCE as the current owner/admin role (the one that ran the migrations; it stays the
-- migration role via MIGRATE_DATABASE_URL). Set the password with psql:
--   psql "$ADMIN_URL" -v app_password="$(cat pw)" -f deploy/db-roles.sql
-- Idempotent. drd_app: no superuser, no CREATEDB/CREATEROLE, no DDL (not owner, no CREATE).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'drd_app') THEN
    CREATE ROLE drd_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
END $$;
ALTER ROLE drd_app WITH LOGIN PASSWORD :'app_password';
ALTER ROLE drd_app SET statement_timeout = '60s';
SELECT format('GRANT CONNECT ON DATABASE %I TO drd_app', current_database()) \gexec
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM drd_app;
GRANT USAGE ON SCHEMA public TO drd_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO drd_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO drd_app;
-- Tables/sequences created by future migrations (run as the current role):
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO drd_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO drd_app;
-- The migration history is the migrator's business only.
REVOKE INSERT, UPDATE, DELETE ON _prisma_migrations FROM drd_app;
-- Auxiliares B1: the hash-chained audit log is append-only for the app role
-- (the trigger also blocks UPDATE/DELETE/TRUNCATE for everyone).
DO $$ BEGIN
  IF to_regclass('public.audit_events') IS NOT NULL THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON audit_events FROM drd_app;
  END IF;
  IF to_regclass('public.notifications') IS NOT NULL THEN
    REVOKE DELETE, TRUNCATE ON notifications FROM drd_app;
  END IF;
END $$;
