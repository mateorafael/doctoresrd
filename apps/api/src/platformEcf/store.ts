/** D1 access for platform e-CFs. Every write is idempotent; e-NCF allocation is atomic (one D1 batch = one transaction). */
import type { D1Like } from "./bindings";
import SCHEMA from "./schemaSql";

/** Row of the ecf_docs D1 table. */
export type EcfRow = {
  id: string; payment_id: string; owner_type: string; owner_id: string; environment: string; simulated: number;
  ecf_type: string; encf: string; emisor_rnc: string; emisor_name: string; buyer_tax_id: string | null; buyer_name: string | null; buyer_email: string | null;
  description: string; quantity: number; currency: string; rate: number;
  orig_net_cents: number; orig_itbis_cents: number; orig_total_cents: number; net_cents: number; itbis_cents: number; total_cents: number;
  period_start: string | null; period_end: string | null; issued_at: string; signed_at: string | null; security_code: string | null; qr_url: string | null;
  signed_xml: string | null; signed_rfce_xml: string | null; status: string; track_id: string | null; dgii_message: string | null; last_error: string | null;
  attempts: number; next_attempt_at: number; lease_token: string | null; lease_until: number; pdf_key: string | null; pdf_bytes: number | null;
  created_at: string; updated_at: string;
};
type NewEcf = Omit<EcfRow, "encf" | "signed_at" | "security_code" | "qr_url" | "signed_xml" | "signed_rfce_xml" | "track_id" | "dgii_message" | "last_error" | "attempts" | "next_attempt_at" | "lease_token" | "lease_until" | "pdf_key" | "pdf_bytes" | "status" | "created_at" | "updated_at">;

const ready = new WeakSet<object>();
/** Creates the D1 table and indexes if missing. */
async function ensureSchema(db: D1Like): Promise<void> {
  if (ready.has(db)) return;
  for (const stmt of SCHEMA.split(";").map((s) => s.replace(/--.*$/gm, "").trim()).filter(Boolean)) await db.prepare(stmt).run();
  ready.add(db);
}

/** Inserts the document with the next e-NCF of its series. Returns the row (existing one if this payment already has an e-CF). */
export async function insertWithEncf(db: D1Like, d: NewEcf, firstNumber = 1): Promise<{ row: EcfRow; created: boolean }> {
  await ensureSchema(db);
  const prev = await byPayment(db, d.payment_id);
  if (prev) return { row: prev, created: false };
  const now = new Date().toISOString();
  const cols = Object.keys(d) as (keyof NewEcf)[];
  // 1) series row; 2) doc with e-NCF = E{tipo}{next:10} (OR IGNORE: payment_id is UNIQUE);
  // 3) advance the series only if THIS number was just used — all in one transaction.
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO ecf_sequences (environment, ecf_type, next) VALUES (?, ?, ?)").bind(d.environment, d.ecf_type, firstNumber),
    db.prepare(
      `INSERT OR IGNORE INTO ecf_docs (${cols.join(", ")}, encf, status, created_at, updated_at)
       SELECT ${cols.map(() => "?").join(", ")}, printf('E%s%010d', s.ecf_type, s.next), 'en_cola', ?, ?
       FROM ecf_sequences s WHERE s.environment = ? AND s.ecf_type = ?`,
    ).bind(...cols.map((c) => d[c]), now, now, d.environment, d.ecf_type),
    db.prepare(
      `UPDATE ecf_sequences SET next = next + 1 WHERE environment = ? AND ecf_type = ?
       AND EXISTS (SELECT 1 FROM ecf_docs e WHERE e.encf = printf('E%s%010d', ecf_sequences.ecf_type, ecf_sequences.next))`,
    ).bind(d.environment, d.ecf_type),
  ]);
  const row = await byPayment(db, d.payment_id);
  if (!row) throw new Error("ECF_INSERT_FAILED");
  return { row, created: row.id === d.id };
}

/** Receipt of a payment. */
export const byPayment = (db: D1Like, paymentId: string) => db.prepare("SELECT * FROM ecf_docs WHERE payment_id = ?").bind(paymentId).first<EcfRow>();
/** Receipt by id. */
export async function byId(db: D1Like, id: string): Promise<EcfRow | null> {
  await ensureSchema(db);
  return db.prepare("SELECT * FROM ecf_docs WHERE id = ?").bind(id).first<EcfRow>();
}
/** Latest receipts of an owner. */
export async function listByOwner(db: D1Like, ownerType: string, ownerId: string, limit = 50): Promise<EcfRow[]> {
  await ensureSchema(db);
  return (await db.prepare("SELECT * FROM ecf_docs WHERE owner_type = ? AND owner_id = ? ORDER BY issued_at DESC LIMIT ?").bind(ownerType, ownerId, limit).all<EcfRow>()).results;
}
/** Receipts in a date range and environment. */
export async function listRange(db: D1Like, f: { from?: string | null; to?: string | null; environment?: string | null; limit: number; offset: number }): Promise<EcfRow[]> {
  await ensureSchema(db);
  const where: string[] = [], args: unknown[] = [];
  if (f.from) { where.push("issued_at >= ?"); args.push(f.from); }
  if (f.to) { where.push("issued_at < ?"); args.push(f.to); }
  if (f.environment) { where.push("environment = ?"); args.push(f.environment); }
  const sql = `SELECT * FROM ecf_docs ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY issued_at ASC LIMIT ? OFFSET ?`;
  return (await db.prepare(sql).bind(...args, f.limit, f.offset).all<EcfRow>()).results;
}
/** Receipts due for (re)submission. */
export async function dueIds(db: D1Like, now: number, limit = 10): Promise<string[]> {
  await ensureSchema(db);
  const r = await db.prepare("SELECT id FROM ecf_docs WHERE status IN ('en_cola', 'firmado', 'enviado') AND next_attempt_at <= ? AND lease_until < ? ORDER BY next_attempt_at LIMIT ?").bind(now, now, limit).all<{ id: string }>();
  return r.results.map((x) => x.id);
}

/** Earliest time (ms) any open e-CF needs work, or null when nothing is pending (Workers alarm scheduling). */
export async function nextDueAt(db: D1Like): Promise<number | null> {
  await ensureSchema(db);
  const r = await db.prepare("SELECT MIN(MAX(next_attempt_at, lease_until)) AS t FROM ecf_docs WHERE status IN ('en_cola', 'firmado', 'enviado')").first<{ t: number | null }>();
  return r?.t == null ? null : Number(r.t);
}

/** Fencing lease: only the holder of `token` may write results; an expired lease can be taken over. */
export async function takeLease(db: D1Like, id: string, token: string, now: number, ms: number): Promise<boolean> {
  const r = await db.prepare("UPDATE ecf_docs SET lease_token = ?, lease_until = ? WHERE id = ? AND lease_until < ?").bind(token, now + ms, id, now).run();
  return (r.meta?.changes ?? 0) === 1;
}
/** Updates a row only while the caller holds its lease token. */
export async function patch(db: D1Like, id: string, token: string | null, p: Partial<EcfRow>): Promise<boolean> {
  const keys = Object.keys(p) as (keyof EcfRow)[];
  const sets = [...keys.map((k) => `${k} = ?`), "updated_at = ?"].join(", ");
  const sql = `UPDATE ecf_docs SET ${sets} WHERE id = ?${token ? " AND lease_token = ?" : ""}`;
  const r = await db.prepare(sql).bind(...keys.map((k) => p[k] ?? null), new Date().toISOString(), id, ...(token ? [token] : [])).run();
  return (r.meta?.changes ?? 0) === 1;
}
