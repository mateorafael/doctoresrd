/**
 * Doctor-to-doctor patient referrals. Fail closed: the referral and its two
 * access-log rows ("referral.send" by the sender, "referral.received" by the
 * receiver — the latter grants record access) are stored together, in one
 * Postgres transaction in database mode.
 */
import { useFakeData } from "../config/dataMode";
import { getAccessLog, toAccessLogEntry, type AccessLogInput } from "./accessLog";
import { newEntityId } from "./ids";

/** A signed referral from one doctor to another for a patient. */
export type ReferralRow = {
  id: string;
  fromDoctorId: string;
  toDoctorId: string;
  patientId: string;
  note: string;
  /** Old drawn signature; null for click-to-sign referrals. */
  signaturePng: Buffer | null;
  signerName: string;
  signerExequatur: string;
  signerSpecialty: string | null;
  signedAt: string | null;
  readAt: string | null;
  createdAt: string;
};

type NewReferral = Omit<ReferralRow, "id" | "readAt" | "createdAt">;

interface ReferralRepository {
  readonly storage: "memory" | "database";
  /** Writes the referral + the audit rows (all or nothing); throws on failure. */
  create(input: NewReferral, audits: (id: string) => AccessLogInput[]): Promise<ReferralRow>;
  get(id: string): Promise<ReferralRow | null>;
  received(doctorId: string, limit: number): Promise<ReferralRow[]>;
  sent(doctorId: string, limit: number): Promise<ReferralRow[]>;
  unreadCount(doctorId: string): Promise<number>;
  /** Sets readAt once (no-op when already read). */
  markRead(id: string, now?: Date): Promise<void>;
  /** Newest referral sent by this doctor (signature reuse). */
  lastSent(doctorId: string): Promise<ReferralRow | null>;
  /** Admin purge: referrals about these patients or from/to these doctors. */
  purge(patientIds: string[], doctorIds: string[], tx?: unknown): Promise<number>;
}

/** Sort comparator: newest first. */
const newest = (a: ReferralRow, b: ReferralRow) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? 1 : -1);

class MemoryReferralRepository implements ReferralRepository {
  readonly storage = "memory" as const;
  rows: ReferralRow[] = [];

  async create(input: NewReferral, audits: (id: string) => AccessLogInput[]): Promise<ReferralRow> {
    const row: ReferralRow = { ...input, id: newEntityId("ref"), readAt: null, createdAt: new Date().toISOString() };
    for (const a of audits(row.id)) await getAccessLog().append(a);
    this.rows.push(row);
    return { ...row };
  }
  async get(id: string) {
    const r = this.rows.find((x) => x.id === id);
    return r ? { ...r } : null;
  }
  async received(doctorId: string, limit: number) {
    return this.rows.filter((r) => r.toDoctorId === doctorId).sort(newest).slice(0, limit);
  }
  async sent(doctorId: string, limit: number) {
    return this.rows.filter((r) => r.fromDoctorId === doctorId).sort(newest).slice(0, limit);
  }
  async unreadCount(doctorId: string) {
    return this.rows.filter((r) => r.toDoctorId === doctorId && !r.readAt).length;
  }
  async markRead(id: string, now = new Date()) {
    const r = this.rows.find((x) => x.id === id);
    if (r && !r.readAt) r.readAt = now.toISOString();
  }
  async lastSent(doctorId: string) {
    return (await this.sent(doctorId, 1))[0] ?? null;
  }
  async purge(patientIds: string[], doctorIds: string[]) {
    const p = new Set(patientIds);
    const d = new Set(doctorIds);
    const before = this.rows.length;
    this.rows = this.rows.filter((r) => !p.has(r.patientId) && !d.has(r.fromDoctorId) && !d.has(r.toDoctorId));
    return before - this.rows.length;
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = any;

/** Maps a database row to a referral. */
function fromDb(r: any): ReferralRow {
  return {
    id: String(r.id),
    fromDoctorId: String(r.fromDoctorId),
    toDoctorId: String(r.toDoctorId),
    patientId: String(r.patientId),
    note: String(r.note),
    signaturePng: r.signaturePng ? Buffer.from(r.signaturePng) : null,
    signerName: String(r.signerName),
    signerExequatur: String(r.signerExequatur),
    signerSpecialty: r.signerSpecialty ?? null,
    signedAt: r.signedAt ? new Date(r.signedAt).toISOString() : null,
    readAt: r.readAt ? new Date(r.readAt).toISOString() : null,
    createdAt: new Date(r.createdAt).toISOString(),
  };
}

class PrismaReferralRepository implements ReferralRepository {
  readonly storage = "database" as const;
  constructor(private readonly db: Db) {}

  async create(input: NewReferral, audits: (id: string) => AccessLogInput[]): Promise<ReferralRow> {
    const id = newEntityId("ref");
    const now = new Date();
    await this.db.$transaction(async (tx: Db) => {
      for (const a of audits(id)) {
        const log = toAccessLogEntry({ ...a, now });
        await tx.accessLog.create({ data: { ...log, createdAt: new Date(log.createdAt) } });
      }
      await tx.referral.create({ data: { ...input, signedAt: input.signedAt ? new Date(input.signedAt) : null, id, createdAt: now } });
    });
    return { ...input, id, readAt: null, createdAt: now.toISOString() };
  }
  async get(id: string) {
    const r = await this.db.referral.findUnique({ where: { id } });
    return r ? fromDb(r) : null;
  }
  async received(doctorId: string, limit: number) {
    const rows = await this.db.referral.findMany({ where: { toDoctorId: doctorId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit });
    return rows.map(fromDb);
  }
  async sent(doctorId: string, limit: number) {
    const rows = await this.db.referral.findMany({ where: { fromDoctorId: doctorId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit });
    return rows.map(fromDb);
  }
  async unreadCount(doctorId: string) {
    return this.db.referral.count({ where: { toDoctorId: doctorId, readAt: null } });
  }
  async markRead(id: string, now = new Date()) {
    await this.db.referral.updateMany({ where: { id, readAt: null }, data: { readAt: now } });
  }
  async lastSent(doctorId: string) {
    return (await this.sent(doctorId, 1))[0] ?? null;
  }
  async purge(patientIds: string[], doctorIds: string[], tx?: unknown) {
    const t = ((tx as Db) ?? this.db).referral;
    const r = await t.deleteMany({
      where: { OR: [{ patientId: { in: patientIds } }, { fromDoctorId: { in: doctorIds } }, { toDoctorId: { in: doctorIds } }] },
    });
    return r.count;
  }
}

let repo: ReferralRepository | null = null;

/** Current referral repository. */
export function getReferralStore(): ReferralRepository {
  if (!repo) {
    if (useFakeData) repo = new MemoryReferralRepository();
    else {
       
      const { prisma } = require("../db/prisma") as typeof import("../db/prisma");
      repo = new PrismaReferralRepository(prisma);
    }
  }
  return repo;
}

/** Test hook: replaces the referral repository. */
export function resetReferralStoreForTests(next: ReferralRepository = new MemoryReferralRepository()): ReferralRepository {
  repo = next;
  return repo;
}
