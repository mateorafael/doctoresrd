# Backups runbook (MISPAS)

**What:** nightly `pg_dump -Fc` of the production Postgres, encrypted with AES-256-GCM
(`BACKUP_ENCRYPTION_KEY`, env var only, never stored in the DB or in Drive), uploaded to a
dedicated Google Drive folder (separate from InstaCloud; free 15 GB, hard stop, no billing).
Files older than `BACKUP_RETENTION_DAYS` (default 30) are deleted after each run.
Code: `apps/api/src/services/backup.ts`. File format: `DRDB1 | iv(12) | ciphertext | tag(16)`.
Name: `doctoresrd-YYYY-MM-DDTHHMMSSZ.dump.enc` (date = Santo Domingo day).

**Schedule:** the API checks every 15 min and runs once per DR day from 03:00 (idempotent:
skips if today's file exists). Because the Free-plan instance can be suspended, an InstaCloud
cron also wakes it: `POST https://api.doctoresrd.com/internal/backup` with header
`Authorization: Bearer $BACKUP_TRIGGER_TOKEN` (`?force=1` forces an extra run). Unknown/short
token -> 404.

## Env vars (API service)
| Name | Purpose |
|---|---|
| `BACKUP_ENCRYPTION_KEY` | 32 bytes hex/base64. **Keep an offline copy** (password manager); without it backups are unreadable. |
| `BACKUP_TRIGGER_TOKEN` | >= 32 chars, for the cron endpoint |
| `GDRIVE_CLIENT_ID`, `GDRIVE_CLIENT_SECRET` | Google Cloud OAuth client (Desktop app), Drive API enabled, no billing account |
| `GDRIVE_REFRESH_TOKEN` | refresh token for scope `https://www.googleapis.com/auth/drive.file` (publish the consent screen to "In production" so it does not expire after 7 days) |
| `GDRIVE_FOLDER_ID` | target Drive folder id (folder must be created by the same OAuth app, or upload one file with it first) |
| `BACKUP_RETENTION_DAYS` | optional, default 30 |

## Check it ran
API log line `backup` with `name`, `bytes`, `pruned` (or `backup failed`). Or list:
`node apps/api/dist/scripts/backupRestore.js --list` (same env vars).

## Restore
Needs `pg_restore` >= the dump's pg_dump version (image ships client 18).
1. Create an empty database (never restore over production unless that is the decision).
2. `RESTORE_DATABASE_URL=postgresql://... BACKUP_ENCRYPTION_KEY=... GDRIVE_*=... node apps/api/dist/scripts/backupRestore.js --latest`
   (or a file name from `--list`, or a local path to a downloaded `.dump.enc`).
3. Compare row counts with the source (query below), then point `DATABASE_URL` at it if needed.
```sql
select tablename, (xpath('/row/c/text()', query_to_xml(format('select count(*) c from %I', tablename), false, true, '')))[1]::text::int
from pg_tables where schemaname='public' order by 1;
```

## Restore test log
- 2026-10-30, local Postgres 17 with migrated + seeded schema: dump -> encrypt -> store -> list ->
  download -> decrypt -> `pg_restore` into an empty DB: row counts of all 40+ tables identical.
  Wrong key -> GCM auth failure (no partial output). Retention: a 59-day-old file was pruned.
- Repeat quarterly and after schema-heavy releases; log the date here.
