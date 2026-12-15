# Backups runbook

**What:** a nightly, encrypted copy of the production database, uploaded to a dedicated Google Drive folder (free 15 GB, no billing). Files older than `BACKUP_RETENTION_DAYS` (default 30) are deleted after each run. Code: `apps/api/src/services/backup.ts`. Backups are disabled in demo mode and when the variables below are missing.

**Format.** Encrypted with AES-256-GCM using `BACKUP_ENCRYPTION_KEY` (environment variable only; never stored in the database or in Drive): `DRDB1 | iv(12) | ciphertext | tag(16)`.

| Runtime | Content | File name (date = Santo Domingo day) |
|---|---|---|
| Cloudflare Workers (production) | A logical dump: every table of the `public` schema as JSON, gzipped (`format: "doctoresrd-json-v1"`). Field-encrypted columns stay encrypted; `bytea` values are hex strings. Workers cannot run `pg_dump`. | `doctoresrd-YYYY-MM-DDTHHMMSSZ.json.gz.enc` |
| Node (local/other hosts) | `pg_dump -Fc` | `doctoresrd-YYYY-MM-DDTHHMMSSZ.dump.enc` |

**Schedule.** On Workers the hourly Durable Object alarm runs the due jobs; the backup job runs once per Santo Domingo day from 03:00 and is idempotent (it skips if today's file exists). The API also exposes `POST /internal/backup` for an external scheduler: header `Authorization: Bearer $BACKUP_TRIGGER_TOKEN` (at least 32 characters; anything else returns 404), and `?force=1` forces an extra run. The Workers deployment does not need it. Backups do not run in GitHub Actions.

## Environment variables (API Worker secrets)

| Name | Purpose |
|---|---|
| `BACKUP_ENCRYPTION_KEY` | 32 bytes, hex or base64. **Keep an offline copy**; without it backups are unreadable. |
| `GDRIVE_CLIENT_ID`, `GDRIVE_CLIENT_SECRET` | Google Cloud OAuth client with the Drive API enabled (no billing account). |
| `GDRIVE_REFRESH_TOKEN` | Refresh token for the `drive.file` scope (publish the consent screen "In production" so it does not expire after 7 days). |
| `GDRIVE_FOLDER_ID` | Target Drive folder (created by the same OAuth app). |
| `BACKUP_RETENTION_DAYS` | Optional, default 30. |
| `BACKUP_TRIGGER_TOKEN` | Optional, only for the `/internal/backup` endpoint. |
| `BACKUP_LOCAL_DIR` | Optional: writes to a local folder instead of Drive (tests and drills). |

## Check that it ran

A successful run logs `backup` with `name`, `bytes` and `pruned`; a failure logs `backup failed` and records an event in the admin Registro (Workers logs are not kept). You can also list the files: `node apps/api/dist/scripts/backupRestore.js --list` (same environment variables).

## Restore

- **`.dump.enc` files (pg_dump):** `backupRestore.js` downloads (or reads a local path), decrypts and runs `pg_restore` into an empty database. It needs `pg_restore` at least as new as the dump:
  `RESTORE_DATABASE_URL=postgresql://... BACKUP_ENCRYPTION_KEY=... GDRIVE_*=... node apps/api/dist/scripts/backupRestore.js --latest` (or a name from `--list`, or a local path). It never defaults to `DATABASE_URL`.
- **`.json.gz.enc` files (what production writes):** `restoreLogicalBackup.ts` downloads (or reads a local path), decrypts with `BACKUP_ENCRYPTION_KEY`, gunzips and loads every table in one transaction. The target must already have the migrated schema (`_prisma_migrations` is not restored; sequences are reset to the restored maximum).

  ```bash
  npm run build:server
  # 1. Check the file first: decrypts, validates and lists rows per table; opens no database connection
  BACKUP_ENCRYPTION_KEY=... GDRIVE_*=... node apps/api/dist/scripts/restoreLogicalBackup.js --latest --dry-run
  # 2. Restore into an empty, migrated database
  RESTORE_DATABASE_URL=postgresql://... BACKUP_ENCRYPTION_KEY=... GDRIVE_*=... node apps/api/dist/scripts/restoreLogicalBackup.js --latest
  ```

  Also accepts a file name from `--list` or a local path. Rules built into the script:
  - The target comes only from `RESTORE_DATABASE_URL`, never from `DATABASE_URL`; the key comes only from `BACKUP_ENCRYPTION_KEY`. Neither the key nor the URL is ever printed.
  - It **refuses** a target that looks like production unless `--force` is passed: the same database as `DATABASE_URL` or `PROD_DATABASE_URL`, a host listed in `RESTORE_PROTECTED_HOSTS` (comma separated), or any target that already has rows in a table the backup would fill.
  - Any error rolls the whole restore back. Neon hosts are reached over WebSocket (port 443); other hosts over plain Postgres (port 5432).
  - Covered by `src/__tests__/restoreLogicalBackup.test.ts` (format, key, guard, dry run) and `restoreLogicalDb.test.ts` (a real Postgres, in the CI `e2e-db` job).

Never restore over production unless that is the decision. Afterwards compare row counts with the source:

```sql
select tablename, (xpath('/row/c/text()', query_to_xml(format('select count(*) c from %I', tablename), false, true, '')))[1]::text::int
from pg_tables where schemaname='public' order by 1;
```

## Restore test log

- 2026-10-30, local Postgres 17 with the migrated and seeded schema (`pg_dump` format): dump, encrypt, store, list, download, decrypt and `pg_restore` into an empty database gave identical row counts for all 40+ tables. A wrong key fails GCM authentication with no partial output. Retention pruned a 59-day-old file.
- 2026-12-14, local Postgres 17 (superuser and non-superuser owner roles): the `restoreLogicalBackup` integration test loads parent/child tables with `bytea`, `jsonb`, `timestamptz` and a serial column, resets the sequence, refuses a non-empty target and rolls back a failed load.
- No drill of a real production `.json.gz.enc` file is recorded yet. Run `--dry-run` on the latest file and restore it into a scratch Neon branch, then log the date here. Repeat quarterly and after schema-heavy releases.
