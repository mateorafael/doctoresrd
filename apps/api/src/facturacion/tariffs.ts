/**
 * Fase 2 — assisted tariff import (CSV/XLSX, no AI) + versioned tariffs.
 * Pipeline: file → sheet grid → header detection (synonym scoring, first 20 rows) → column mapping
 * → row extraction (no garbage) → matching (code → memory → exact description → fuzzy %) → review tray
 * → preview (ok / revisar / error, price up/down) → apply as a new version (valid from) → revert.
 * Nothing touches tariffs until apply. Original file kept for audit.
 */
import { createHash } from "node:crypto";
import type { FactTariffImport } from "@prisma/client";
import { parseCsv } from "./csv";
import { FactError, invalid, notFound } from "./context";
import type { Db } from "./db";
import { normCode, normalize, parseMoneyCents, parsePercentBp, similarity } from "./text";
import { readXlsx, type Sheet } from "./xlsx";

/** Columns a tariff spreadsheet can map. */
export const FIELDS = ["codigo", "descripcion", "tarifa", "cobertura", "copago", "autorizacion"] as const;
/** One mappable column. */
export type Field = (typeof FIELDS)[number];
/** Column index of each mapped field. */
export type Cols = Partial<Record<Field, number>>;
/** A known header synonym for a field. */
export type Synonym = { field: string; synonym: string };
/** How coverage values are written: auto-detect, percent (80) or fraction (0.8). */
export type Scale = "auto" | "percent" | "fraction";
const FUZZY_MIN = 0.5;
const MAX_FILE_BYTES = 4 * 1024 * 1024;

// ---------------- pure ----------------

function fieldOf(cell: string, syn: Synonym[]): Field | null {
  const n = normalize(cell);
  if (!n) return null;
  let best: { f: Field; len: number } | null = null;
  for (const s of syn) {
    if (!(FIELDS as readonly string[]).includes(s.field)) continue;
    const hit = n === s.synonym || ` ${n} `.includes(` ${s.synonym} `);
    if (hit && (!best || s.synonym.length > best.len)) best = { f: s.field as Field, len: s.synonym.length };
  }
  return best?.f ?? null;
}

type Detection = { headerRow: number | null; candidates: { row: number; score: number }[]; needsManual: boolean; reasons: string[] };

/** Scores the first 20 rows; 1-based row numbers. Asks for manual marking when unsure (never guesses). */
export function detectHeader(rows: string[][], syn: Synonym[], merged: string[] = []): Detection {
  const candidates: { row: number; score: number; ok: boolean }[] = [];
  for (let i = 0; i < Math.min(20, rows.length); i++) {
    const fs = new Set((rows[i] ?? []).map((c) => fieldOf(c, syn)).filter(Boolean) as Field[]);
    if (fs.size >= 2) candidates.push({ row: i + 1, score: fs.size, ok: fs.has("tarifa") && (fs.has("codigo") || fs.has("descripcion")) });
  }
  const reasons: string[] = [];
  const good = candidates.filter((c) => c.ok).sort((a, b) => b.score - a.score || a.row - b.row);
  if (!good.length) reasons.push("No se encontró una fila de encabezados con tarifa y código o descripción.");
  if (good.length > 1) reasons.push("Hay varias filas que parecen encabezados (¿varias tablas?).");
  if (merged.length) reasons.push("La hoja tiene celdas combinadas.");
  return { headerRow: good[0]?.row ?? null, candidates: candidates.map(({ row, score }) => ({ row, score })), needsManual: reasons.length > 0, reasons };
}

/** Saved mapping (by header text) wins; else synonyms. */
export function proposeMapping(header: string[], syn: Synonym[], saved?: Partial<Record<Field, string>> | null): Cols {
  const cols: Cols = {};
  const used = new Set<number>();
  if (saved) {
    for (const f of FIELDS) {
      const want = saved[f] ? normalize(saved[f]!) : "";
      const i = want ? header.findIndex((h, j) => !used.has(j) && normalize(h) === want) : -1;
      if (i >= 0) { cols[f] = i; used.add(i); }
    }
  }
  header.forEach((h, i) => {
    if (used.has(i)) return;
    const f = fieldOf(h, syn);
    if (f && cols[f] === undefined) { cols[f] = i; used.add(i); }
  });
  return cols;
}

type RawRow = { row: number; code: string | null; description: string; priceCents: number | null; coverageBp: number | null; copayCents: number | null; requiresAuth: boolean | null; error?: string };

/** Parses "sí/no/x/1/0" style cells. */
const yesNo = (s: string): boolean | null => {
  const n = normalize(s);
  if (["si", "s", "x", "yes", "true", "1", "requiere", "requerida"].includes(n)) return true;
  if (["no", "n", "false", "0", "no requiere"].includes(n)) return false;
  return null;
};

/** Data rows between header and endRow (or the first blank row). Skips blanks, repeated headers and section titles. */
export function extractRows(rows: string[][], headerRow: number, endRow: number | null, cols: Cols, scale: Scale): { rows: RawRow[]; skipped: number } {
  if (cols.tarifa === undefined || (cols.codigo === undefined && cols.descripcion === undefined)) throw invalid("El mapeo necesita tarifa y código o descripción.", "MAPPING_INCOMPLETE");
  const header = rows[headerRow - 1] ?? [];
  const headerKey = normalize(header.join(" "));
  const cell = (r: string[], f: Field) => (cols[f] === undefined ? "" : (r[cols[f]!] ?? "").trim());
  const last = Math.min(endRow ?? rows.length, rows.length);
  const covRaw: string[] = [];
  const pre: { r: string[]; row: number }[] = [];
  let skipped = 0;
  for (let i = headerRow; i < last; i++) {
    const r = rows[i] ?? [];
    if (!r.some((c) => c && c.trim())) {
      if (endRow === null && pre.length) break; // end of table
      continue;
    }
    if (normalize(r.join(" ")) === headerKey) { skipped++; continue; }
    const code = cell(r, "codigo"), desc = cell(r, "descripcion"), price = cell(r, "tarifa");
    if (!code && !desc) { skipped++; continue; }
    if (!price && (!code || !desc)) { skipped++; continue; } // section title ("LABORATORIO")
    pre.push({ r, row: i + 1 });
    const cv = cell(r, "cobertura");
    if (cv) covRaw.push(cv);
  }
  const eff: "percent" | "fraction" =
    scale !== "auto" ? scale : covRaw.length && covRaw.every((v) => !v.includes("%") && Number(v.replace(",", ".")) <= 1) ? "fraction" : "percent";
  return {
    skipped,
    rows: pre.map(({ r, row }) => {
      const code = cell(r, "codigo") || null, description = cell(r, "descripcion");
      const p = cell(r, "tarifa"), cv = cell(r, "cobertura"), cp = cell(r, "copago"), au = cell(r, "autorizacion");
      const priceCents = p ? parseMoneyCents(p) : null;
      const coverageBp = cv ? parsePercentBp(cv, eff) : null;
      const copayCents = cp ? parseMoneyCents(cp) : null;
      const out: RawRow = { row, code, description, priceCents, coverageBp, copayCents, requiresAuth: au ? yesNo(au) : null };
      if (!p) out.error = "Sin tarifa";
      else if (priceCents === null) out.error = `Tarifa no válida o ambigua: "${p}"`;
      else if (cv && coverageBp === null) out.error = `Cobertura no válida: "${cv}"`;
      else if (cp && copayCents === null) out.error = `Copago no válido: "${cp}"`;
      return out;
    }),
  };
}

type ServiceRef = { id: string; code: string | null; normalized: string; description: string };
type MemoryRef = { serviceId: string | null; discarded: boolean };
type Status = "ok" | "revisar" | "error" | "descartada";
type MatchedRow = RawRow & { status: Status; serviceId: string | null; matchedBy: "codigo" | "memoria" | "descripcion" | "manual" | null; suggestion: { serviceId: string; description: string; pct: number } | null };

/** Matching keys of a row (normalized code and description). */
const memKeys = (r: { code: string | null; description: string }) => [...(r.code ? [`c:${normCode(r.code)}`] : []), ...(normalize(r.description) ? [`d:${normalize(r.description)}`] : [])];

/** (a) exact code, (b) confirmed memory for this ARS, exact normalized description; (c) fuzzy → review tray only. */
export function matchRows(raw: RawRow[], services: ServiceRef[], memory: Map<string, MemoryRef>): MatchedRow[] {
  const byCode = new Map(services.filter((s) => s.code).map((s) => [normCode(s.code!), s]));
  const byDesc = new Map<string, ServiceRef>();
  for (const s of services) if (!byDesc.has(s.normalized)) byDesc.set(s.normalized, s);
  return raw.map((r) => {
    const base = { ...r, serviceId: null, matchedBy: null, suggestion: null } as MatchedRow;
    if (r.error) return { ...base, status: "error" };
    const s0 = r.code ? byCode.get(normCode(r.code)) : undefined;
    if (s0) return { ...base, status: "ok", serviceId: s0.id, matchedBy: "codigo" };
    for (const k of memKeys(r)) {
      const m = memory.get(k);
      if (m?.discarded) return { ...base, status: "descartada", matchedBy: "memoria" };
      if (m?.serviceId && services.some((s) => s.id === m.serviceId)) return { ...base, status: "ok", serviceId: m.serviceId, matchedBy: "memoria" };
    }
    const s1 = byDesc.get(normalize(r.description));
    if (s1 && r.description) return { ...base, status: "ok", serviceId: s1.id, matchedBy: "descripcion" };
    let best: { s: ServiceRef; v: number } | null = null;
    for (const s of services) {
      const v = similarity(r.description, s.description);
      if (!best || v > best.v) best = { s, v };
    }
    return { ...base, status: "revisar", suggestion: best && best.v >= FUZZY_MIN ? { serviceId: best.s.id, description: best.s.description, pct: Math.round(best.v * 100) } : null };
  });
}

type Change = "nuevo" | "sube" | "baja" | "igual";
/** Counts new, changed, unchanged and unmatched rows. */
function summarize(rows: (MatchedRow & { change?: Change })[]) {
  const c = (f: (r: MatchedRow & { change?: Change }) => boolean) => rows.filter(f).length;
  return {
    total: rows.length, ok: c((r) => r.status === "ok"), revisar: c((r) => r.status === "revisar"), error: c((r) => r.status === "error"), descartadas: c((r) => r.status === "descartada"),
    sube: c((r) => r.change === "sube"), baja: c((r) => r.change === "baja"), nuevo: c((r) => r.change === "nuevo"), igual: c((r) => r.change === "igual"),
  };
}

/** Parses an uploaded file into sheets. CSV → one sheet. PDF / images are out of scope. */
function parseTariffFile(fileName: string, bytes: Buffer): Sheet[] {
  if (bytes.length > MAX_FILE_BYTES) throw invalid("El archivo supera 4 MB.", "FILE_TOO_LARGE");
  const isZip = bytes.length > 4 && bytes.readUInt32LE(0) === 0x04034b50;
  if (/\.xlsx$/i.test(fileName) || isZip) {
    try {
      const s = readXlsx(bytes);
      if (!s.length) throw new Error("empty");
      return s;
    } catch {
      throw invalid("No se pudo leer el Excel (.xlsx).", "BAD_FILE");
    }
  }
  if (/\.(csv|txt)$/i.test(fileName)) return [{ name: "CSV", rows: parseCsv(bytes.toString("utf8")), merged: [] }];
  throw invalid("Formato no soportado. Sube CSV o Excel (.xlsx). PDF y fotos no se importan.", "UNSUPPORTED_FILE");
}

// ---------------- DB ----------------

export type ImportParams = { sheet?: string | null; headerRow?: number | null; endRow?: number | null; cols?: Cols | null; scale?: Scale };
type MappingJson = { cols: Cols; scale: Scale };

/** Header synonyms (global plus entity's). */
async function loadSynonyms(db: Db): Promise<Synonym[]> {
  return db.factHeaderSynonym.findMany({ select: { field: true, synonym: true } });
}

/** Current applied version for (entity, ARS, plan) at a date: plan-specific first, then the ARS-wide ("") tariff. */
export async function versionAt(db: Db, entityId: string, arsId: string, plan: string | null, at: Date) {
  for (const p of plan ? [plan, ""] : [""]) {
    const v = await db.factTariffVersion.findFirst({
      where: { entityId, arsId, plan: p, status: "aplicada", validFrom: { lte: at } },
      orderBy: [{ validFrom: "desc" }, { version: "desc" }],
      include: { items: true },
    });
    if (v) return v;
  }
  return null;
}

/** Reads the spreadsheet, maps columns and matches rows to the service catalog. */
export async function analyze(db: Db, imp: FactTariffImport, p: ImportParams = {}) {
  const sheets = parseTariffFile(imp.fileName, Buffer.from(imp.fileBytes));
  const sheetName = p.sheet !== undefined ? p.sheet : imp.sheet;
  const sheet = sheets.find((s) => s.name === sheetName) ?? sheets[0]!;
  const syn = await loadSynonyms(db);
  const detection = detectHeader(sheet.rows, syn, sheet.merged);
  const headerRow = p.headerRow !== undefined && p.headerRow !== null ? p.headerRow : (sheet.name === imp.sheet ? imp.headerRow : null) ?? detection.headerRow;
  const endRow = p.endRow !== undefined ? p.endRow : imp.endRow;
  const prevMap = (imp.mapping as MappingJson | null) ?? null;
  const scale: Scale = p.scale ?? prevMap?.scale ?? "auto";
  const preview = sheet.rows.slice(0, 40).map((r) => r.slice(0, 20));
  const base = { sheets: sheets.map((s) => s.name), sheet: sheet.name, merged: sheet.merged, detection, preview, headerRow, endRow, scale };
  if (!headerRow || headerRow < 1 || headerRow > sheet.rows.length) {
    await db.factTariffImport.update({ where: { id: imp.id }, data: { sheet: sheet.name, headerRow: null, rows: [] } });
    return { ...base, cols: {} as Cols, rows: [] as MatchedRow[], skipped: 0, summary: summarize([]) };
  }
  const header = sheet.rows[headerRow - 1] ?? [];
  const saved = p.cols ? null : (await db.factArsMapping.findUnique({ where: { entityId_arsId: { entityId: imp.entityId, arsId: imp.arsId } } }))?.mapping as Partial<Record<Field, string>> | null;
  const cols = p.cols ?? (prevMap?.cols && Object.keys(prevMap.cols).length && headerRow === imp.headerRow ? prevMap.cols : proposeMapping(header, syn, saved));
  let extracted: { rows: RawRow[]; skipped: number } = { rows: [], skipped: 0 };
  let mappingError: string | null = null;
  try {
    extracted = extractRows(sheet.rows, headerRow, endRow ?? null, cols, scale);
  } catch (e) {
    if (!(e instanceof FactError)) throw e;
    mappingError = e.message;
  }
  const services = await db.factService.findMany({ where: { entityId: imp.entityId, active: true }, select: { id: true, code: true, normalized: true, description: true } });
  const mem = await db.factMatchMemory.findMany({ where: { entityId: imp.entityId, arsId: imp.arsId } });
  const memory = new Map(mem.map((m) => [m.key, { serviceId: m.serviceId, discarded: m.discarded }]));
  const matched = matchRows(extracted.rows, services, memory);
  // duplicates: the same service twice in one file → second is an error
  const seen = new Set<string>();
  for (const r of matched) {
    if (r.status !== "ok" || !r.serviceId) continue;
    if (seen.has(r.serviceId)) Object.assign(r, { status: "error", error: "Servicio repetido en el archivo", serviceId: null });
    else seen.add(r.serviceId);
  }
  const current = await versionAt(db, imp.entityId, imp.arsId, imp.plan || null, new Date());
  const curPrice = new Map((current?.items ?? []).map((i) => [i.serviceId, i.priceCents]));
  const rows = matched.map((r) => {
    if (r.status !== "ok" || !r.serviceId || r.priceCents === null) return r;
    const old = curPrice.get(r.serviceId);
    return { ...r, change: (old === undefined ? "nuevo" : r.priceCents > old ? "sube" : r.priceCents < old ? "baja" : "igual") as Change, previousCents: old ?? null };
  });
  await db.factTariffImport.update({ where: { id: imp.id }, data: { sheet: sheet.name, headerRow, endRow: endRow ?? null, mapping: { cols, scale } as object, rows: rows as object[] } });
  return { ...base, headerRow, cols, mappingError, rows, skipped: extracted.skipped, summary: summarize(rows), currentVersion: current ? { id: current.id, version: current.version, validFrom: current.validFrom } : null };
}

/** Stores an uploaded tariff file as a draft import. */
export async function createImport(db: Db, entityId: string, by: string, input: { arsId: string; plan: string; fileName: string; bytes: Buffer }) {
  parseTariffFile(input.fileName, input.bytes); // validates before storing
  const sha = createHash("sha256").update(input.bytes).digest("hex");
  return db.factTariffImport.create({
    data: {
      entityId, arsId: input.arsId, plan: input.plan, fileName: input.fileName.slice(0, 200),
      fileMime: /\.xlsx$/i.test(input.fileName) ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "text/csv",
      fileSha256: sha, fileBytes: new Uint8Array(input.bytes), createdBy: by,
    },
  });
}

/** Loads a draft import of the entity. */
export async function getDraft(db: Db, entityId: string, id: string) {
  const imp = await db.factTariffImport.findFirst({ where: { id, entityId } });
  if (!imp) throw notFound();
  return imp;
}

/** What the user decided for an unmatched row. */
export type RowAction = { action: "emparejar"; serviceId: string } | { action: "crear"; code?: string | null; description?: string; kind?: string } | { action: "descartar" };

/** Review tray: resolve one row; the decision is remembered for this ARS. */
export async function resolveRow(db: Db, imp: FactTariffImport, rowNo: number, a: RowAction, by: string) {
  if (imp.status !== "borrador") throw invalid("La importación ya no es editable.", "IMPORT_CLOSED");
  const row = ((imp.rows as MatchedRow[] | null) ?? []).find((r) => r.row === rowNo);
  if (!row) throw notFound();
  let serviceId: string | null = null;
  if (a.action === "emparejar") {
    const s = await db.factService.findFirst({ where: { id: a.serviceId, entityId: imp.entityId, active: true } });
    if (!s) throw invalid("Servicio no encontrado en tu catálogo.");
    serviceId = s.id;
  } else if (a.action === "crear") {
    const s = await createService(db, imp.entityId, { code: a.code ?? row.code, description: a.description || row.description, kind: a.kind ?? "otro" });
    serviceId = s.id;
  }
  const keys = memKeys(row);
  for (const key of keys) {
    await db.factMatchMemory.upsert({
      where: { entityId_arsId_key: { entityId: imp.entityId, arsId: imp.arsId, key } },
      create: { entityId: imp.entityId, arsId: imp.arsId, key, serviceId, discarded: a.action === "descartar", createdBy: by },
      update: { serviceId, discarded: a.action === "descartar", createdBy: by },
    });
  }
  return { serviceId, keys: keys.length };
}

/** Service kinds. */
export const KINDS = ["consulta", "procedimiento", "examen", "medicamento", "otro"] as const;
/** Creates a catalog service. */
export async function createService(db: Db, entityId: string, s: { code?: string | null; description: string; kind?: string; particularPriceCents?: number | null }) {
  const description = (s.description ?? "").trim().slice(0, 300);
  if (!description) throw invalid("La descripción es obligatoria.");
  const code = s.code ? s.code.trim().slice(0, 40) : null;
  if (code && (await db.factService.findFirst({ where: { entityId, code } }))) throw invalid("Ya existe un servicio con ese código.", "DUPLICATE_CODE");
  return db.factService.create({
    data: { entityId, code, description, normalized: normalize(description), kind: (KINDS as readonly string[]).includes(s.kind ?? "") ? s.kind! : "otro", particularPriceCents: s.particularPriceCents ?? null },
  });
}

/** Applies OK rows as a new version (valid from a date). Rows in the tray/errors are NOT applied. */
export async function applyImport(db: Db, imp: FactTariffImport, validFrom: Date, by: string) {
  if (imp.status !== "borrador") throw invalid("La importación ya fue aplicada o descartada.", "IMPORT_CLOSED");
  const rows = ((imp.rows as MatchedRow[] | null) ?? []).filter((r) => r.status === "ok" && r.serviceId && r.priceCents !== null);
  if (!rows.length) throw invalid("No hay filas listas para aplicar.", "NOTHING_TO_APPLY");
  return db.$transaction(async (tx) => {
    const fresh = await tx.factTariffImport.updateMany({ where: { id: imp.id, status: "borrador" }, data: { status: "aplicada", appliedAt: new Date() } });
    if (fresh.count !== 1) throw invalid("La importación ya fue aplicada.", "IMPORT_CLOSED");
    const last = await tx.factTariffVersion.findFirst({ where: { entityId: imp.entityId, arsId: imp.arsId, plan: imp.plan }, orderBy: { version: "desc" } });
    const v = await tx.factTariffVersion.create({
      data: {
        entityId: imp.entityId, arsId: imp.arsId, plan: imp.plan, version: (last?.version ?? 0) + 1, validFrom, importId: imp.id, createdBy: by,
        items: { create: rows.map((r) => ({ serviceId: r.serviceId!, arsCode: r.code, priceCents: r.priceCents!, coverageBp: r.coverageBp, copayCents: r.copayCents, requiresAuth: r.requiresAuth })) },
      },
    });
    const m = imp.mapping as MappingJson | null;
    const sheets = parseTariffFile(imp.fileName, Buffer.from(imp.fileBytes));
    const header = (sheets.find((s) => s.name === imp.sheet) ?? sheets[0]!).rows[(imp.headerRow ?? 1) - 1] ?? [];
    const byText: Partial<Record<Field, string>> = {};
    for (const [f, i] of Object.entries(m?.cols ?? {})) if (header[i as number]) byText[f as Field] = header[i as number]!;
    await tx.factArsMapping.upsert({ where: { entityId_arsId: { entityId: imp.entityId, arsId: imp.arsId } }, create: { entityId: imp.entityId, arsId: imp.arsId, mapping: byText }, update: { mapping: byText } });
    return { version: v, applied: rows.length };
  });
}

/** Reverts a whole applied import/version (kept for history; lookups skip it). */
export async function revertVersion(db: Db, entityId: string, versionId: string, by: string) {
  const r = await db.factTariffVersion.updateMany({ where: { id: versionId, entityId, status: "aplicada" }, data: { status: "revertida", revertedAt: new Date(), revertedBy: by } });
  if (r.count !== 1) throw notFound();
}
