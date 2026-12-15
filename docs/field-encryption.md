# Field encryption (clinical data at rest)

AES-256-GCM in the API data layer (`apps/api/src/db/fieldCrypto.ts`, Prisma client extension
in `db/prisma.ts`). Key: `FIELD_ENCRYPTION_KEY` (32 bytes hex/base64), env var only, never in
the DB or backups. Keep an offline copy: losing it makes the data unreadable.

Encrypted: `medical_record_entries.body` + `.data` (diagnoses, notes, prescriptions, lab
orders/results), `record_attachments.data` (uploaded files), `media_assets.data` (photos),
`referrals.note`, `patients.medicalConditions/allergies/continuousMedications`.
Not encrypted (needed for lookup/listing): cédula, names, titles, types, dates.
Format: text `enc:f1:iv:tag:ct`, Json as the string `encj:f1:…`, bytes `DRDE1|iv|tag|ct`.
Rows without a prefix are legacy plaintext and still read. No key set = pass-through.

## Enable in production
1. Confirm a backup ran (docs/backups.md).
2. Set `FIELD_ENCRYPTION_KEY` as a secret on the API Worker (`drd-api`) and redeploy ([hosting-region.md](hosting-region.md)). New writes are encrypted.
3. Backfill (takes a fresh backup first), run from a trusted machine with the owner `DATABASE_URL` ([db-access.md](db-access.md)): `node apps/api/dist/scripts/encryptFields.js` (dry run),
   then `... --apply`. Updates on append-only tables are allowed only with
   `app.field_crypto=on` and only when nothing but the encrypted columns changes
   (migration `20261030120000_field_encryption_backfill_guard`).
4. Rollback: `... --decrypt --apply` writes plaintext back (verified byte-identical locally).
