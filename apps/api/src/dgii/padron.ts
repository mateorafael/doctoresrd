/**
 * Padrón público de contribuyentes de la DGII (archivo gratuito DGII_RNC.zip, sin scraping).
 * Se importa a la tabla dgii_rnc una vez al día (solo contribuyentes ACTIVOS, para mantener la tabla pequeña).
 * Formato: RNC|Nombre|Nombre comercial|Actividad|...|Fecha|Estado|Régimen (latin1).
 */
import { createInflateRaw } from "node:zlib";
import { Readable } from "node:stream";
import { createInterface } from "node:readline";
import { isDemoMode } from "../config/demoMode";
import { useFakeData } from "../config/dataMode";
import { moduleLogger } from "../observability/logger";
import { parseTaxId, type TaxIdKind } from "./taxId";

const log = moduleLogger("dgii-padron");
const PADRON_URL = process.env.DGII_PADRON_URL || "https://dgii.gov.do/app/WebApps/Consultas/RNC/DGII_RNC.zip";
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36";

type PadronRow = { rnc: string; name: string; commercialName: string | null; activity: string | null; status: string | null; regime: string | null };

/** Parses one line of the DGII RNC registry (padrón) file. */
export function parsePadronLine(line: string): PadronRow | null {
  const f = line.split("|").map((x) => x.trim());
  const rnc = f[0] ?? "";
  if (!/^(\d{9}|\d{11})$/.test(rnc) || !f[1]) return null;
  const n = (s?: string) => (s ? s.slice(0, 200) : null);
  return { rnc, name: f[1].slice(0, 200), commercialName: n(f[2]), activity: n(f[3]), status: n(f[9]), regime: n(f[10]) };
}

/** Lee el primer archivo de un .zip (deflate o stored) como líneas latin1, sin dependencias. */
export async function* zipLines(zip: Buffer): AsyncGenerator<string> {
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65557); i--) if (zip.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("ZIP inválido");
  const cd = zip.readUInt32LE(eocd + 16);
  if (zip.readUInt32LE(cd) !== 0x02014b50) throw new Error("ZIP inválido");
  const method = zip.readUInt16LE(cd + 10);
  const size = zip.readUInt32LE(cd + 20);
  const lho = zip.readUInt32LE(cd + 42);
  const start = lho + 30 + zip.readUInt16LE(lho + 26) + zip.readUInt16LE(lho + 28);
  const data = zip.subarray(start, start + size);
  const src = Readable.from([data]);
  const stream = method === 8 ? src.pipe(createInflateRaw()) : src;
  stream.setEncoding("latin1");
  for await (const l of createInterface({ input: stream, crlfDelay: Infinity })) yield l;
}

interface PadronStore {
  get(rnc: string): Promise<PadronRow | null>;
  upsertMany(rows: PadronRow[], seenAt: Date): Promise<void>;
  pruneBefore(seenAt: Date): Promise<number>;
  count(): Promise<number>;
}

/** In-memory RNC registry (tests and demo mode). */
export class MemoryPadronStore implements PadronStore {
  rows = new Map<string, PadronRow & { seenAt: Date }>();
  async get(r: string) { const x = this.rows.get(r); return x ? { rnc: x.rnc, name: x.name, commercialName: x.commercialName, activity: x.activity, status: x.status, regime: x.regime } : null; }
  async upsertMany(rows: PadronRow[], seenAt: Date) { for (const r of rows) this.rows.set(r.rnc, { ...r, seenAt }); }
  async pruneBefore(d: Date) { let n = 0; for (const [k, v] of this.rows) if (v.seenAt < d) { this.rows.delete(k); n++; } return n; }
  async count() { return this.rows.size; }
}

class PrismaPadronStore implements PadronStore {
  private db() { return (require("../db/prisma") as typeof import("../db/prisma")).prisma; }  
  async get(rnc: string) {
    const r = await this.db().dgiiRnc.findUnique({ where: { rnc } });
    return r ? { rnc: r.rnc, name: r.name, commercialName: r.commercialName, activity: r.activity, status: r.status, regime: r.regime } : null;
  }
  async upsertMany(rows: PadronRow[], seenAt: Date) {
    if (!rows.length) return;
    const col = <K extends keyof PadronRow>(k: K) => rows.map((r) => r[k]);
    await this.db().$executeRawUnsafe(
      `INSERT INTO "dgii_rnc" ("rnc","name","commercialName","activity","status","regime","seenAt")
       SELECT u.*, $7::timestamp FROM unnest($1::text[],$2::text[],$3::text[],$4::text[],$5::text[],$6::text[]) AS u
       ON CONFLICT ("rnc") DO UPDATE SET "name"=EXCLUDED."name","commercialName"=EXCLUDED."commercialName","activity"=EXCLUDED."activity",
         "status"=EXCLUDED."status","regime"=EXCLUDED."regime","seenAt"=EXCLUDED."seenAt"`,
      col("rnc"), col("name"), col("commercialName"), col("activity"), col("status"), col("regime"), seenAt,
    );
  }
  async pruneBefore(d: Date) { return (await this.db().dgiiRnc.deleteMany({ where: { seenAt: { lt: d } } })).count; }
  count() { return this.db().dgiiRnc.count(); }
}

let store: PadronStore | null = null;
/** Current RNC registry store. */
export function padronStore(): PadronStore { return (store ??= useFakeData ? new MemoryPadronStore() : new PrismaPadronStore()); }
/** Test hook: replaces the RNC registry store. */
export function setPadronStoreForTests(s: PadronStore | null): void { store = s; }

type ImportResult = { rows: number; pruned: number; ms: number };
let running = false;

/** Importa un DGII_RNC.zip ya descargado. Solo poda si la importación trajo un volumen razonable. */
export async function importPadronZip(zip: Buffer, now = new Date(), minRowsToPrune = 100_000): Promise<ImportResult> {
  const t0 = Date.now();
  const st = padronStore();
  let batch: PadronRow[] = [];
  let rows = 0;
  for await (const line of zipLines(zip)) {
    const r = parsePadronLine(line);
    if (!r || r.status !== "ACTIVO") continue;
    batch.push(r);
    rows++;
    if (batch.length >= 5000) { await st.upsertMany(batch, now); batch = []; }
  }
  await st.upsertMany(batch, now);
  const pruned = rows >= minRowsToPrune ? await st.pruneBefore(now) : 0;
  return { rows, pruned, ms: Date.now() - t0 };
}

/** Downloads the DGII registry archive. */
export async function downloadPadron(url = PADRON_URL): Promise<Buffer> {
  if (isDemoMode()) throw new Error("DEMO_MODE: no se descarga el padrón de la DGII");
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/zip,*/*" }, signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`DGII respondió ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.readUInt32LE(0) !== 0x04034b50) throw new Error("La DGII no devolvió un ZIP");
  return buf;
}

type PadronStatus = { lastImportAt: string | null; rows: number | null; error: string | null; lastAttemptAt: string | null };
const KEY = "dgii_padron";
/** Settings store (where the import status is kept). */
async function settings() { return (await import("../azul/store")).azulStore(); }
/** Status of the last registry import. */
export async function padronStatus(): Promise<PadronStatus> {
  const v = (await (await settings()).getSetting(KEY)) as Partial<PadronStatus> | undefined;
  return { lastImportAt: v?.lastImportAt ?? null, rows: v?.rows ?? null, error: v?.error ?? null, lastAttemptAt: v?.lastAttemptAt ?? null };
}

/** Descarga e importa; guarda el estado. Un solo proceso a la vez (por instancia). */
export async function syncPadron(now = new Date()): Promise<PadronStatus> {
  if (running) return padronStatus();
  running = true;
  const prev = await padronStatus();
  const s = await settings();
  try {
    const r = await importPadronZip(await downloadPadron(), now);
    const out = { lastImportAt: now.toISOString(), rows: r.rows, error: null, lastAttemptAt: now.toISOString() };
    await s.setSetting(KEY, out, "job");
    log.info(r, "padrón DGII importado");
    return out;
  } catch (e) {
    const out = { ...prev, error: (e as Error).message.slice(0, 200), lastAttemptAt: now.toISOString() };
    await s.setSetting(KEY, out, "job");
    log.warn({ err: out.error }, "padrón DGII: falló la importación");
    return out;
  } finally {
    running = false;
  }
}

/** Para el cron: importa si pasaron ≥ 20 h desde el último intento. */
export async function padronTick(now = new Date()): Promise<void> {
  if (process.env.DGII_PADRON_SYNC === "0") return;
  const st = await padronStatus();
  const last = st.lastAttemptAt ? Date.parse(st.lastAttemptAt) : 0;
  if (now.getTime() - last < 20 * 3_600_000) return;
  await syncPadron(now);
}

type TaxIdLookup = { taxId: string; kind: TaxIdKind; valid: boolean; found: boolean; name: string | null; commercialName: string | null; status: string | null; personaJuridica: boolean };

/** Valida forma + dígito verificador y busca en el padrón. Válido = dígito correcto o presente en el padrón. */
export async function lookupTaxId(v: unknown): Promise<TaxIdLookup | null> {
  const p = parseTaxId(v);
  if (!p) return null;
  const r = await padronStore().get(p.id);
  return {
    taxId: p.id, kind: p.kind, valid: p.checkOk || !!r, found: !!r, name: r?.name ?? null, commercialName: r?.commercialName ?? null,
    status: r?.status ?? null, personaJuridica: p.kind === "rnc",
  };
}
