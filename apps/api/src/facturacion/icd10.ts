/**
 * ICD-10 (CIE-10) codes for Facturación claims: CSV import and search.
 */
import { parseCsv } from "./csv";
import { factDb, type Db } from "./db";

/**
 * CIE-10 importer (CSV: code, description). We do NOT ship a code list: the owner
 * imports an official file (e.g. the OPS/OMS Spanish CIE-10 table). Header row is
 * auto-detected; source label is stored per code.
 */
const ICD10_RE = /^[A-Z][0-9]{2}(\.?[0-9A-Z]{1,4})?$/;

/** Parses a code,description CSV, counting rejected rows. */
export function parseIcd10Csv(text: string): { rows: { code: string; description: string }[]; rejected: number } {
  const all = parseCsv(text);
  let rejected = 0;
  const rows: { code: string; description: string }[] = [];
  const seen = new Set<string>();
  for (const r of all) {
    const code = (r[0] ?? "").trim().toUpperCase();
    const description = (r.slice(1).join(" ").trim() || "").slice(0, 300);
    if (!ICD10_RE.test(code) || !description) {
      rejected++;
      continue;
    }
    if (seen.has(code)) continue;
    seen.add(code);
    rows.push({ code, description });
  }
  // a header line ("codigo,descripcion") counts as rejected — report it honestly
  return { rows, rejected };
}

/** Imports ICD-10 codes into the database. */
export async function importIcd10(text: string, source: string, db: Db = factDb()): Promise<{ imported: number; rejected: number }> {
  const { rows, rejected } = parseIcd10Csv(text);
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    await db.$transaction(
      chunk.map((r) =>
        db.factIcd10Code.upsert({ where: { code: r.code }, create: { ...r, source }, update: { description: r.description, source } })
      )
    );
  }
  return { imported: rows.length, rejected };
}

/** Searches ICD-10 codes by code prefix or description words. */
export async function searchIcd10(q: string, db: Db = factDb()) {
  const t = q.trim().slice(0, 60);
  if (!t) return [];
  return db.factIcd10Code.findMany({
    where: { OR: [{ code: { startsWith: t.toUpperCase() } }, { description: { contains: t, mode: "insensitive" } }] },
    orderBy: { code: "asc" },
    take: 20,
    select: { code: true, description: true },
  });
}
