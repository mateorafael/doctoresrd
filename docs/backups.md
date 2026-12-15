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
- **`.json.gz.enc` files (what production writes):** the repository has **no restore script for the logical dump yet**. Decrypt with `decryptBackup` (`services/backup.ts`), gunzip, and load each table's rows into a database that already has the migrated schema. Treat this as a manual procedure until a script exists.

Never restore over production unless that is the decision. Afterwards compare row counts with the source:

```sql
select tablename, (xpath('/row/c/text()', query_to_xml(format('select count(*) c from %I', tablename), false, true, '')))[1]::text::int
from pg_tables where schemaname='public' order by 1;
```

## Restore test log

- 2026-10-30, local Postgres 17 with the migrated and seeded schema (`pg_dump` format): dump, encrypt, store, list, download, decrypt and `pg_restore` into an empty database gave identical row counts for all 40+ tables. A wrong key fails GCM authentication with no partial output. Retention pruned a 59-day-old file.
- No restore drill of the Workers JSON dump is recorded. Run one, then log the date here. Repeat quarterly and after schema-heavy releases.
