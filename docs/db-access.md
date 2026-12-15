# Database access

The production database is Neon Postgres. The API (Cloudflare Worker `drd-api`) connects with the Neon serverless driver over WebSocket on port 443 (`@prisma/adapter-neon`). Hosting overview: [hosting-region.md](hosting-region.md).

## Least-privilege runtime role

`deploy/db-roles.sql` (idempotent) creates `drd_app`: LOGIN, no superuser/createdb/createrole/replication/bypassrls, DML only (SELECT/INSERT/UPDATE/DELETE plus sequences), no CREATE on schema `public`, not the owner of any table (so no ALTER/DROP), read-only on `_prisma_migrations`, 60 s statement timeout. Default privileges cover tables created by future migrations. CI runs the DB integration tests as this role.

Apply it as the owner role, from a machine that can reach the database:

```bash
psql "$OWNER_URL" -v ON_ERROR_STOP=1 -v app_password="$(cat /path/to/pw)" -f deploy/db-roles.sql
```

The API's `DATABASE_URL` secret should use the `drd_app` user; the owner URL is used only for migrations. Rollback: point `DATABASE_URL` back to the owner URL.

## Migrations

Migrations are committed under `apps/api/prisma/migrations/` and are applied with the **owner** role, never at runtime:

- `npm run db:migrate` (`prisma migrate deploy`) from a machine that can reach Postgres on port 5432.
- `DATABASE_URL=<owner URL> node apps/api/scripts/neonMigrate.mjs [--dry-run]` where only port 443 is reachable. It applies the pending migrations over Neon's WebSocket driver, each in its own transaction, and records them exactly like Prisma.

Apply a migration before deploying the code that needs it. Billing migrations have their reversal in `apps/api/prisma/down/`.

## Network

The Neon endpoint is reached over TLS with a password. Neon's own network controls (IP allow list, private networking) are configured in the Neon console and are **not tracked in this repository**; confirm their state there. The Worker side has no static outbound IP.

## Maintenance access

For backfills ([field-encryption.md](field-encryption.md)), restore drills ([backups.md](backups.md)) or admin `psql`, connect with the owner URL from a trusted machine and keep the URL out of chat, logs and commits. Scripts live in `apps/api/src/scripts/`.
