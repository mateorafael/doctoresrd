/**
 * One-time (re-runnable) migration: shrink images already stored in Postgres.
 *
 *   npx tsx src/scripts/optimizeStoredImages.ts                      # dry run: only reports sizes
 *   npx tsx src/scripts/optimizeStoredImages.ts --apply              # backs up originals, then updates
 *   npx tsx src/scripts/optimizeStoredImages.ts --apply --backup-dir=/safe/place
 *   npx tsx src/scripts/optimizeStoredImages.ts --apply --include-attachments   # ALSO record attachments (see below)
 *
 * - media_assets (profile photos / covers): avatars → 512 px, covers → 1600 px, WebP, EXIF stripped.
 *   Rows keep their id, so every /media/:id URL keeps working (the response uses the stored mimeType).
 * - record_attachments are clinical records (append-only, may be diagnostic X-rays): NOT touched unless
 *   --include-attachments is given. PDFs are never touched. X-ray-like attachments use the 2400 px / q90 profile.
 * - Idempotent: a row is only rewritten if the new bytes are at least 5 % smaller, so a second run is a no-op.
 * - Backup: original bytes of every row about to change are written to <backup-dir>/<table>/<id> plus a manifest.json
 *   BEFORE the first update. Restore = write the file back into the `data` column and mimeType from the manifest.
 */
import fs from "fs";
import path from "path";
import { prisma } from "../db/prisma";
import { optimizeImage, type ImageProfile } from "../services/imageOptimize";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const INCLUDE_ATT = args.includes("--include-attachments");
const backupDir = path.resolve(args.find((a) => a.startsWith("--backup-dir="))?.split("=")[1] ?? `backups/images-${new Date().toISOString().replace(/[:.]/g, "-")}`);

type Change = { table: string; id: string; mimeType: string; before: number; after: number; data: Buffer; newMime: string };

/** Bytes as KB text. */
const mb = (n: number) => `${(n / 1024).toFixed(1)} KB`;

/** CLI: recompresses stored images that are larger than needed. */
async function main() {
  const changes: Change[] = [];
  let scanned = 0;
  let before = 0;

  const media = await prisma.mediaAsset.findMany({ select: { id: true, kind: true, mimeType: true, data: true } });
  for (const m of media) {
    scanned++;
    const buf = Buffer.from(m.data);
    before += buf.length;
    const o = await optimizeImage(buf, m.mimeType, m.kind === "cover" ? "photo" : "avatar");
    if (o.changed && o.data.length <= buf.length * 0.95) {
      changes.push({ table: "media_assets", id: m.id, mimeType: m.mimeType, before: buf.length, after: o.data.length, data: o.data, newMime: o.mimeType });
    }
  }

  if (INCLUDE_ATT) {
    const atts = await prisma.recordAttachment.findMany({ where: { mimeType: { startsWith: "image/" } }, select: { id: true, mimeType: true, data: true, entry: { select: { type: true } } } });
    for (const a of atts) {
      if (!a.data) continue;
      scanned++;
      const buf = Buffer.from(a.data);
      before += buf.length;
      const profile: ImageProfile = ["dental_procedure", "dental_images"].includes(a.entry.type as string) ? "xray" : "photo";
      const o = await optimizeImage(buf, a.mimeType, profile);
      if (o.changed && o.data.length <= buf.length * 0.95) {
        changes.push({ table: "record_attachments", id: a.id, mimeType: a.mimeType, before: buf.length, after: o.data.length, data: o.data, newMime: o.mimeType });
      }
    }
  }

  const saved = changes.reduce((s, c) => s + c.before - c.after, 0);
  console.log(`${APPLY ? "APPLY" : "DRY RUN"}: scanned ${scanned} images (${mb(before)}), ${changes.length} would shrink, saving ${mb(saved)}`);
  for (const c of changes) console.log(`  ${c.table}/${c.id}: ${mb(c.before)} → ${mb(c.after)}`);
  if (!APPLY || !changes.length) return;

  // 1. Backup everything that will change, 2. only then update.
  for (const t of new Set(changes.map((c) => c.table))) fs.mkdirSync(path.join(backupDir, t), { recursive: true });
  const manifest: Array<{ table: string; id: string; mimeType: string; bytes: number }> = [];
  for (const c of changes) {
    const row =
      c.table === "media_assets"
        ? await prisma.mediaAsset.findUnique({ where: { id: c.id }, select: { data: true } })
        : await prisma.recordAttachment.findUnique({ where: { id: c.id }, select: { data: true } });
    if (!row?.data) continue;
    fs.writeFileSync(path.join(backupDir, c.table, c.id), Buffer.from(row.data));
    manifest.push({ table: c.table, id: c.id, mimeType: c.mimeType, bytes: c.before });
  }
  fs.writeFileSync(path.join(backupDir, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(`Backup written to ${backupDir} (${manifest.length} files)`);

  for (const c of changes) {
    const data = { data: new Uint8Array(c.data), mimeType: c.newMime, byteSize: c.data.length };
    if (c.table === "media_assets") await prisma.mediaAsset.update({ where: { id: c.id }, data });
    else await prisma.recordAttachment.update({ where: { id: c.id }, data });
  }
  console.log(`Updated ${changes.length} rows.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
