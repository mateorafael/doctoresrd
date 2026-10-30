# Database access lockdown

## Network: no IP allowlist on InstaCloud -> close the public endpoint instead
InstaCloud has no Postgres IP-allowlist setting (CLI `insta postgres --help`, v0.1.26: only
`private-access` / `public-access`). The stronger equivalent: private networking only.
1. `insta postgres private-access on` -> mints `DATABASE_PRIVATE_URL` (resolves only inside InstaCloud compute).
2. Point the API's `DATABASE_URL` at the private URL (`insta secrets bind ... --source-name DATABASE_PRIVATE_URL`), redeploy, check `/health` (`persistence.ready: true`).
3. `insta postgres public-access off` (read its impact preview first). Laptops/CI can no longer
   connect; for a restore drill or admin psql, temporarily `public-access on`, then off again.
Backups are unaffected (they run inside the API compute).

## Least-privilege runtime role
`deploy/db-roles.sql` (idempotent) creates `drd_app`: LOGIN, no superuser/createdb/createrole/
replication/bypassrls, DML only (SELECT/INSERT/UPDATE/DELETE + sequences), no CREATE on schema
`public`, not owner of any table (so no ALTER/DROP), read-only on `_prisma_migrations`, 60 s
statement timeout. Default privileges cover tables created by future migrations.
The existing owner role becomes the **migration role** via `MIGRATE_DATABASE_URL`
(`apps/api/docker-start.sh` uses it for `prisma migrate deploy`; falls back to `DATABASE_URL`).

Apply (as the current owner role, from a machine that can reach the DB):
```
psql "$OWNER_URL" -v ON_ERROR_STOP=1 -v app_password="$(cat /path/to/pw)" -f deploy/db-roles.sql
```
Then on the API service: `MIGRATE_DATABASE_URL` = the current owner URL, `DATABASE_URL` = same
URL with user `drd_app` and its password. Redeploy; `/health` ok.
Rollback: set `DATABASE_URL` back to the owner URL.

Tested locally (Postgres 17, non-superuser owner with CREATEROLE like a managed admin):
script runs twice cleanly; as `drd_app` CREATE TABLE / ALTER TABLE / `prisma migrate deploy`
/ writes to `_prisma_migrations` are refused; DB persistence tests, nightly backup (pg_dump)
and the field-encryption backfill all work as `drd_app`.
