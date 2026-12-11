/**
 * Restore an encrypted backup into a Postgres database (see docs/backups.md).
 *   RESTORE_DATABASE_URL=postgres://... node dist/scripts/backupRestore.js [fileName|--latest] [--list]
 * Needs BACKUP_ENCRYPTION_KEY and the same storage env (GDRIVE_* or BACKUP_LOCAL_DIR).
 * A local path to a .dump.enc file also works as the first argument.
 */
import "dotenv/config";
import { existsSync, readFileSync } from "fs";
import { decryptBackup, pgRestore, storage } from "../services/backup";

/** CLI: restores a database backup. */
async function main() {
  const arg = process.argv[2] ?? "--latest";
  const files = await storage.list().catch(() => []);
  if (arg === "--list") { for (const f of files) console.log(f.createdTime, f.name); return; }
  const target = process.env.RESTORE_DATABASE_URL;
  if (!target) throw new Error("RESTORE_DATABASE_URL is required (never defaults to DATABASE_URL)");
  let blob: Buffer;
  if (existsSync(arg)) blob = readFileSync(arg);
  else {
    const f = arg === "--latest" ? files.sort((a, b) => a.createdTime.localeCompare(b.createdTime))[files.length - 1] : files.find((x) => x.name === arg);
    if (!f) throw new Error(`backup not found: ${arg}`);
    console.log("downloading", f.name);
    blob = await storage.download(f);
  }
  await pgRestore(target, decryptBackup(blob));
  console.log("restore ok");
}
main().catch((e) => { console.error(String(e.message ?? e)); process.exit(1); });
