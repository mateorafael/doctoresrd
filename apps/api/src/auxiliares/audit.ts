/**
 * Auxiliares audit log (bitácora): an append-only, hash-chained event log.
 *
 * Every event stores the hash of the previous event in the same chain (one chain
 * per doctor or facility), so any later edit or deletion breaks verifyAudit().
 * Values are sanitized and personal data is masked before storage (Ley 172-13:
 * log who did what, without copying patient data into the log).
 */
import { randomUUID } from "node:crypto";
import type { Request } from "express";
import { useFakeData } from "../config/dataMode";
import { recordEvent } from "../observability/events";
import { moduleLogger } from "../observability/logger";
import { redactValue } from "../observability/redact";
import { getClientIp, hashClientIp } from "../services/reviewSecurity";
import { canonicalJson, sha256Hex } from "./canonical";
import { maskCedula3 } from "./mask";

/**
 * Bitácora inmutable (Auxiliares B1, decision 2). Separate from access_logs
 * (which stays fail-closed). Append-only in the DB (trigger + drd_app has only
 * SELECT/INSERT). One hash chain per owner entity (chainKey):
 *   hash = sha256(prevHash + canonicalJson(event))   (prevHash of seq 1 = GENESIS)
 * audit.log() is fail-open: a write failure never breaks the business action; it
 * goes to the technical log + an "audit.write_failed" alert in the admin Registro.
 */
const log = moduleLogger("audit");
const GENESIS = "0".repeat(64);

/** Actor snapshot frozen at the time of the event (masked cédula only). */
export type ActorSnapshot = {
  userId: string | null;
  membershipId: string | null;
  role: string;
  title: string | null;
  name: string;
  profession: string | null;
  cedulaMasked: string | null;
  ownerType: string | null;
  ownerId: string | null;
  ownerName: string | null;
  display: string;
};

type ActorInput = {
  userId?: string | null;
  membershipId?: string | null;
  role: string;
  title?: string | null;
  name: string;
  profession?: string | null;
  /** Raw or masked; only the last 3 digits are ever stored. */
  cedula?: string | null;
  ownerType?: string | null;
  ownerId?: string | null;
  ownerName?: string | null;
};

/** "Lic. María Loba, Auxiliar de Dr. Manuel Cruz" / identity-only for doctors, facilities, admins. */
export function buildActorSnapshot(a: ActorInput): ActorSnapshot {
  const person = [a.title?.trim(), a.name.trim()].filter(Boolean).join(" ");
  const display =
    a.membershipId && a.ownerName
      ? `${person}, Auxiliar de ${a.ownerName.trim()}`
      : person;
  return {
    userId: a.userId ?? null,
    membershipId: a.membershipId ?? null,
    role: a.role,
    title: a.title?.trim() || null,
    name: a.name.trim(),
    profession: a.profession?.trim() || null,
    cedulaMasked: maskCedula3(a.cedula),
    ownerType: a.ownerType ?? null,
    ownerId: a.ownerId ?? null,
    ownerName: a.ownerName?.trim() || null,
    display,
  };
}

/** One stored audit event, including its position (seq) and hash chain links. */
export type AuditEventRow = {
  id: string;
  chainKey: string;
  seq: number;
  prevHash: string;
  hash: string;
  actor: ActorSnapshot;
  actorUserId: string | null;
  membershipId: string | null;
  actorDisplay: string;
  action: string;
  object: string | null;
  patientId: string | null;
  before: unknown;
  after: unknown;
  ipHash: string | null;
  userAgent: string | null;
  createdAt: string;
};

type AuditInput = {
  chainKey: string;
  actor: ActorSnapshot;
  action: string;
  object?: string | null;
  patientId?: string | null;
  before?: unknown;
  after?: unknown;
  req?: Request;
  ipHash?: string | null;
  userAgent?: string | null;
  now?: Date;
};

/** Keys never stored in before/after, whatever the caller passes. */
const SENSITIVE =
  /pass|token|secret|cedula|c[eé]dula|totp|otp|code|hash|body|note|diagnos|allerg|medic|condition|result|photo|data|name|nombre|apellido|email|correo|mail|phone|tel[eé]?f|movil|celular|whatsapp|address|direcc|text|coment|comment|motivo|reason|descrip|mensaje|message/i;

/**
 * Compliance rule (approved 31 oct 2026): no audit payload may carry a patient's name,
 * cédula, email, phone or free text. Besides the key denylist, a string value is kept
 * only if it looks like an identifier / enum / ISO date (no spaces, no "@", ≤80 chars)
 * and is not a bare 7+ digit number (cédula / phone). Anything else → "[omitido]".
 */
const SAFE_STRING = /^[A-Za-z0-9_:.+-]{1,80}$/;
/** True when a string is safe to store verbatim (short, no control characters). */
function safeAuditString(s: string): boolean {
  return SAFE_STRING.test(s) && !/^[+]?\d[\d-]{6,}$/.test(s);
}

/** Recursively trims and masks values before they enter the log (bounded depth). */
function sanitizeValues(v: unknown, depth = 0): unknown {
  if (v === null || v === undefined) return null;
  if (depth > 4) return "[…]";
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => sanitizeValues(x, depth + 1));
  if (typeof v === "object" && !(v instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      out[k] = SENSITIVE.test(k) ? "[omitido]" : sanitizeValues(x, depth + 1);
    }
    return out;
  }
  if (typeof v === "string") return safeAuditString(v) ? v : "[omitido]";
  if (v instanceof Date) return v.toISOString();
  return redactValue(v);
}

/** The exact object that is hashed (everything but id-independent chain fields). */
function hashableEvent(e: Omit<AuditEventRow, "hash" | "prevHash">): Record<string, unknown> {
  return {
    id: e.id,
    chainKey: e.chainKey,
    seq: e.seq,
    actor: e.actor,
    actorUserId: e.actorUserId,
    membershipId: e.membershipId,
    actorDisplay: e.actorDisplay,
    action: e.action,
    object: e.object,
    patientId: e.patientId,
    before: e.before,
    after: e.after,
    ipHash: e.ipHash,
    userAgent: e.userAgent,
    createdAt: e.createdAt,
  };
}

/** SHA-256 over the previous hash plus the canonical event, linking the chain. */
function computeHash(prevHash: string, e: Omit<AuditEventRow, "hash" | "prevHash">): string {
  return sha256Hex(prevHash + canonicalJson(hashableEvent(e)));
}

/** Filters for listing audit events (chain, actor, action, date range…). */
export type AuditFilters = {
  chainKey: string;
  actorUserId?: string;
  membershipId?: string;
  action?: string;
  patientId?: string;
  from?: Date;
  to?: Date;
};

/** Storage contract for audit events (append-only: there is no update or delete). */
export interface AuditRepository {
  append(build: (prev: { seq: number; hash: string } | null) => AuditEventRow): Promise<AuditEventRow>;
  search(f: AuditFilters, offset: number, limit: number): Promise<{ items: AuditEventRow[]; total: number }>;
  /** Whole chain, oldest first (audit:verify). */
  chain(chainKey: string): Promise<AuditEventRow[]>;
  chainKeys(): Promise<string[]>;
}

/** In-memory filter matching, mirroring the Prisma where clause. */
function matches(r: AuditEventRow, f: AuditFilters): boolean {
  if (r.chainKey !== f.chainKey) return false;
  if (f.actorUserId && r.actorUserId !== f.actorUserId) return false;
  if (f.membershipId && r.membershipId !== f.membershipId) return false;
  if (f.action && r.action !== f.action) return false;
  if (f.patientId && r.patientId !== f.patientId) return false;
  const t = Date.parse(r.createdAt);
  if (f.from && t < f.from.getTime()) return false;
  if (f.to && t >= f.to.getTime()) return false;
  return true;
}

/** In-memory audit repository (tests and demo mode). */
export class MemoryAuditRepository implements AuditRepository {
  readonly rows: AuditEventRow[] = [];
  async append(build: (prev: { seq: number; hash: string } | null) => AuditEventRow): Promise<AuditEventRow> {
    // Serialized (single-threaded JS + no await between read and push).
    const probe = build(null);
    const prev = [...this.rows].reverse().find((r) => r.chainKey === probe.chainKey) ?? null;
    const row = prev ? build({ seq: prev.seq, hash: prev.hash }) : probe;
    this.rows.push(JSON.parse(JSON.stringify(row)) as AuditEventRow);
    return row;
  }
  async search(f: AuditFilters, offset: number, limit: number) {
    const all = this.rows.filter((r) => matches(r, f)).reverse();
    return { items: all.slice(offset, offset + limit).map((r) => ({ ...r })), total: all.length };
  }
  async chain(chainKey: string) {
    return this.rows.filter((r) => r.chainKey === chainKey).sort((a, b) => a.seq - b.seq);
  }
  async chainKeys() {
    return [...new Set(this.rows.map((r) => r.chainKey))];
  }
}

type Delegate = {
  create(a: { data: Record<string, unknown> }): Promise<unknown>;
  findFirst(a: Record<string, unknown>): Promise<Record<string, unknown> | null>;
  findMany(a: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
  count(a: Record<string, unknown>): Promise<number>;
};
type Client = {
  auditEvent: Delegate;
  $transaction<T>(fn: (tx: Client & { $executeRaw: (q: TemplateStringsArray, ...v: unknown[]) => Promise<number> }) => Promise<T>): Promise<T>;
};

/** Maps a database row to an AuditEventRow. */
function fromDb(r: Record<string, unknown>): AuditEventRow {
  return {
    ...(r as unknown as AuditEventRow),
    before: r.before ?? null,
    after: r.after ?? null,
    createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
  };
}

/** Builds the Prisma where clause for the given filters. */
function where(f: AuditFilters): Record<string, unknown> {
  return {
    chainKey: f.chainKey,
    ...(f.actorUserId ? { actorUserId: f.actorUserId } : {}),
    ...(f.membershipId ? { membershipId: f.membershipId } : {}),
    ...(f.action ? { action: f.action } : {}),
    ...(f.patientId ? { patientId: f.patientId } : {}),
    ...(f.from || f.to ? { createdAt: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lt: f.to } : {}) } } : {}),
  };
}

/** Postgres audit repository; appends inside a transaction so seq/hash stay consistent. */
export class PrismaAuditRepository implements AuditRepository {
  constructor(private readonly db: Client) {}
  async append(build: (prev: { seq: number; hash: string } | null) => AuditEventRow): Promise<AuditEventRow> {
    const chainKey = build(null).chainKey;
    return this.db.$transaction(async (tx) => {
      // Serialize writers of one chain (UNIQUE(chainKey, seq) is the backstop).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"audit:" + chainKey}))`;
      const last = await tx.auditEvent.findFirst({ where: { chainKey }, orderBy: { seq: "desc" }, select: { seq: true, hash: true } });
      const row = build(last ? { seq: Number(last.seq), hash: String(last.hash) } : null);
      const data: Record<string, unknown> = { ...row, createdAt: new Date(row.createdAt) };
      if (data.before === null) delete data.before; // Prisma: undefined → SQL NULL
      if (data.after === null) delete data.after;
      await tx.auditEvent.create({ data });
      return row;
    });
  }
  async search(f: AuditFilters, offset: number, limit: number) {
    const w = where(f);
    const [rows, total] = await Promise.all([
      this.db.auditEvent.findMany({ where: w, orderBy: [{ createdAt: "desc" }, { seq: "desc" }], skip: offset, take: limit }),
      this.db.auditEvent.count({ where: w }),
    ]);
    return { items: rows.map(fromDb), total };
  }
  async chain(chainKey: string) {
    return (await this.db.auditEvent.findMany({ where: { chainKey }, orderBy: { seq: "asc" } })).map(fromDb);
  }
  async chainKeys() {
    const rows = await this.db.auditEvent.findMany({ distinct: ["chainKey"], select: { chainKey: true } });
    return rows.map((r) => String(r.chainKey));
  }
}

let repo: AuditRepository | null = null;
/** Current audit repository: Postgres when available, otherwise in memory. */
export function getAuditRepository(): AuditRepository {
  if (!repo) {
    if (useFakeData) repo = new MemoryAuditRepository();
    else {
       
      const { prisma } = require("../db/prisma") as typeof import("../db/prisma");
      repo = new PrismaAuditRepository(prisma as unknown as Client);
    }
  }
  return repo;
}
/** Test hook: swaps the audit repository and returns it. */
export function setAuditRepositoryForTests(next?: AuditRepository): AuditRepository {
  repo = next ?? new MemoryAuditRepository();
  return repo;
}

/** Prepares a row builder that links to the previous event once it is known. */
function buildRow(input: AuditInput): (prev: { seq: number; hash: string } | null) => AuditEventRow {
  const id = randomUUID();
  const createdAt = (input.now ?? new Date()).toISOString();
  const ipHash = input.ipHash ?? (input.req ? hashClientIp(getClientIp(input.req)) : null);
  const ua = input.userAgent ?? (input.req ? String(input.req.headers["user-agent"] ?? "").slice(0, 300) || null : null);
  const before = input.before === undefined ? null : sanitizeValues(input.before);
  const after = input.after === undefined ? null : sanitizeValues(input.after);
  return (prev) => {
    const base = {
      id,
      chainKey: input.chainKey,
      seq: (prev?.seq ?? 0) + 1,
      actor: input.actor,
      actorUserId: input.actor.userId,
      membershipId: input.actor.membershipId,
      actorDisplay: input.actor.display,
      action: input.action,
      object: input.object == null ? null : safeAuditString(input.object) ? input.object : "[omitido]",
      patientId: input.patientId ?? null,
      before,
      after,
      ipHash,
      userAgent: ua,
      createdAt,
    };
    // Round-trip through JSON so the hashed form equals what the DB returns.
    const norm = JSON.parse(JSON.stringify(base)) as Omit<AuditEventRow, "hash" | "prevHash">;
    const prevHash = prev?.hash ?? GENESIS;
    return { ...norm, prevHash, hash: computeHash(prevHash, norm) };
  };
}

/** Strict append (throws). Prefer audit.log(). */
export async function appendAuditEvent(input: AuditInput): Promise<AuditEventRow> {
  if (!input.chainKey || !input.action) throw new Error("chainKey and action are required");
  return getAuditRepository().append(buildRow(input));
}

/** Convenience API used across the module to record and read audit events. */
export const audit = {
  /** Fail-open: never throws; returns the row or null (alert raised). */
  async log(input: AuditInput): Promise<AuditEventRow | null> {
    try {
      return await appendAuditEvent(input);
    } catch (err) {
      log.error({ err: (err as Error)?.message, action: input.action, chainKey: input.chainKey }, "audit.write_failed");
      recordEvent({
        type: "audit.write_failed",
        level: "error",
        summary: `Bitácora: no se pudo registrar "${input.action}"`,
        details: { action: input.action, chainKey: input.chainKey },
      });
      return null;
    }
  },
};

type VerifyResult = {
  chainKey: string;
  events: number;
  ok: boolean;
  problems: Array<{ seq: number; id: string; reason: "hash_mismatch" | "prev_mismatch" | "seq_gap" }>;
};

/** Checks one chain: every row's prevHash and hash must match a recomputation. */
function verifyRows(chainKey: string, rows: AuditEventRow[]): VerifyResult {
  const problems: VerifyResult["problems"] = [];
  let prevHash = GENESIS;
  let expectSeq = 1;
  for (const r of rows) {
    if (r.seq !== expectSeq) problems.push({ seq: r.seq, id: r.id, reason: "seq_gap" });
    if (r.prevHash !== prevHash) problems.push({ seq: r.seq, id: r.id, reason: "prev_mismatch" });
    const { hash: _h, prevHash: _p, ...rest } = r;
    if (computeHash(r.prevHash, rest) !== r.hash) problems.push({ seq: r.seq, id: r.id, reason: "hash_mismatch" });
    prevHash = r.hash;
    expectSeq = r.seq + 1;
  }
  return { chainKey, events: rows.length, ok: problems.length === 0, problems };
}

/** Verifies one chain (or all chains) and reports the first broken link, if any. */
export async function verifyAudit(chainKey?: string, repository = getAuditRepository()): Promise<VerifyResult[]> {
  const keys = chainKey ? [chainKey] : await repository.chainKeys();
  const out: VerifyResult[] = [];
  for (const k of keys) out.push(verifyRows(k, await repository.chain(k)));
  return out;
}
