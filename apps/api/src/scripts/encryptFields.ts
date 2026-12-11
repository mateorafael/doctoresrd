/**
 * One-off backfill for field encryption (db/fieldCrypto.ts). Reversible.
 *   node dist/scripts/encryptFields.js            # dry run: counts plaintext/encrypted values
 *   node dist/scripts/encryptFields.js --apply    # encrypt legacy plaintext rows
 *   node dist/scripts/encryptFields.js --decrypt --apply   # rollback: write plaintext back
 * Takes a fresh encrypted backup first (services/backup.ts) unless --no-backup.
 * Needs FIELD_ENCRYPTION_KEY (and BACKUP_* / GDRIVE_* for the backup).
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { ENCRYPTED_FIELDS, decryptAny, encryptValue, fieldKey, isEncrypted } from "../db/fieldCrypto";
import { runBackup } from "../services/backup";

/** True when a CLI flag is present. */
const has = (f: string) => process.argv.includes(f);

/** CLI: encrypts sensitive patient fields still stored in plain text (--dry-run to preview). */
async function main() {
  const apply = has("--apply"), decrypt = has("--decrypt");
  if (!fieldKey()) throw new Error("FIELD_ENCRYPTION_KEY not set");
  if (apply && !has("--no-backup")) {
    const r = await runBackup({ force: true });
    if ("skipped" in r) throw new Error(`backup ${r.skipped}; refusing (use --no-backup only after a manual backup)`);
    console.log("backup", r.name);
  }
  const db = new PrismaClient(); // raw client: sees stored values
  const d = db as unknown as Record<string, { findMany: (a: object) => Promise<Record<string, unknown>[]> }>;
  for (const [model, spec] of Object.entries(ENCRYPTED_FIELDS)) {
    const fields = Object.keys(spec);
    let todo = 0, done = 0, cursor: string | undefined;
    for (;;) {
      const rows = await d[model].findMany({ select: { id: true, ...Object.fromEntries(fields.map((f) => [f, true])) }, take: 50, orderBy: { id: "asc" }, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) });
      if (!rows.length) break;
      cursor = rows[rows.length - 1].id as string;
      for (const row of rows) {
        const data: Record<string, unknown> = {};
        for (const f of fields) {
          const v = row[f];
          if (v == null || (Array.isArray(v) && !v.length)) continue;
          if (!decrypt && !isEncrypted(v)) data[f] = encryptValue(spec[f], v);
          if (decrypt && (isEncrypted(v) || (Array.isArray(v) && v.some(isEncrypted)))) data[f] = decryptAny(v);
        }
        if (!Object.keys(data).length) { done++; continue; }
        todo++;
        if (apply)
          await db.$transaction(async (tx) => {
            await tx.$executeRawUnsafe(`SELECT set_config('app.field_crypto', 'on', true)`);
            await (tx as unknown as Record<string, { update: (a: object) => Promise<unknown> }>)[model].update({ where: { id: row.id }, data });
          });
      }
    }
    console.log(`${model}: ${todo} rows ${apply ? "rewritten" : "to rewrite"}, ${done} already ${decrypt ? "plaintext" : "encrypted"}`);
  }
  await db.$disconnect();
}
main().catch((e) => { console.error(String(e?.message ?? e).slice(0, 500)); process.exit(1); });
