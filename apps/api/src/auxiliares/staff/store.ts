/**
 * Auxiliares B2 — staff identity repository. Postgres in database mode (decision 3:
 * authorization reads Postgres directly, not the in-memory cache), memory otherwise.
 */
import { useFakeData } from "../../config/dataMode";

/** A staff (Auxiliar) account: identity, credentials, 2FA and lifecycle fields. */
export type StaffUserRow = {
  id: string;
  title: string;
  firstNames: string;
  lastNames: string;
  cedulaEnc: string;
  cedulaBidx: string;
  email: string;
  profession: string | null;
  passwordHash: string | null;
  sessionVersion: number;
  totpSecretEnc: string | null;
  totpEnabledAt: Date | null;
  totpLastStep: number | null;
  recoveryCodeHashes: string[];
  photoEnc: string | null;
  activatedAt: Date | null;
  deactivatedAt?: Date | null;
  anonymizedAt?: Date | null;
  lastLoginAt: Date | null;
  createdAt: Date;
};
/** State of a team membership. */
export type MembershipStatus = "invitado" | "activo" | "revocado";
/** Who can have a team. */
export type OwnerType = "doctor" | "pharmacy" | "laboratory";
/** A staff user's membership in one professional's team. */
export type MembershipRow = {
  id: string;
  staffUserId: string;
  ownerType: OwnerType;
  ownerId: string;
  kind: string;
  status: MembershipStatus;
  professionalIds: string[];
  template: string;
  invitedById: string;
  invitedAt: Date;
  activatedAt: Date | null;
  revokedAt: Date | null;
  lastAccessAt: Date | null;
};
/** What a one-time token is for. */
export type TokenPurpose = "invite" | "reset" | "email_change";
/** A one-time token (only its hash is stored). */
export type TokenRow = {
  id: string;
  purpose: TokenPurpose;
  tokenHash: string;
  staffUserId: string;
  membershipId: string | null;
  newEmail: string | null;
  expiresAt: Date;
  usedAt: Date | null;
  invalidatedAt: Date | null;
  failedAttempts: number;
  createdAt: Date;
};
/** A staff login session. */
export type SessionRow = {
  id: string;
  staffUserId: string;
  membershipId: string | null;
  sessionVersion: number;
  reauthAt: Date | null;
  ipHash: string | null;
  userAgent: string | null;
  createdAt: Date;
  lastSeenAt: Date;
  revokedAt: Date | null;
  revokedReason: string | null;
};
type AcceptanceRow = {
  id: string;
  staffUserId: string;
  document: string;
  version: string;
  textHash: string;
  ipHash: string | null;
  userAgent: string | null;
  acceptedAt: Date;
};
type SettingsRow = { ownerKey: string; ownerIsProfessional: boolean | null; requireTotp: boolean; signatureRequired?: boolean };

interface StaffRepository {
  getUser(id: string): Promise<StaffUserRow | null>;
  getUserByBidx(bidx: string): Promise<StaffUserRow | null>;
  getUserByEmail(email: string): Promise<StaffUserRow | null>;
  createUser(u: StaffUserRow): Promise<void>;
  updateUser(id: string, patch: Partial<StaffUserRow>): Promise<void>;
  getMembership(id: string): Promise<MembershipRow | null>;
  listMemberships(q: { staffUserId?: string; ownerType?: string; ownerId?: string; status?: string }): Promise<MembershipRow[]>;
  createMembership(m: MembershipRow): Promise<void>;
  updateMembership(id: string, patch: Partial<MembershipRow>): Promise<void>;
  createToken(t: TokenRow): Promise<void>;
  getTokenByHash(h: string): Promise<TokenRow | null>;
  updateToken(id: string, patch: Partial<TokenRow>): Promise<void>;
  /** Marks every live token of that purpose (optionally for one membership) as invalidated. */
  invalidateTokens(staffUserId: string, purpose: TokenPurpose, membershipId?: string | null): Promise<number>;
  countTokensSince(staffUserId: string, purpose: TokenPurpose, since: Date, membershipId?: string | null): Promise<number>;
  createSession(s: SessionRow): Promise<void>;
  getSession(id: string): Promise<SessionRow | null>;
  updateSession(id: string, patch: Partial<SessionRow>): Promise<void>;
  listSessions(staffUserId: string): Promise<SessionRow[]>;
  revokeSessions(staffUserId: string, reason: string, exceptId?: string | null): Promise<number>;
  addAcceptance(a: AcceptanceRow): Promise<void>;
  listAcceptances(staffUserId: string): Promise<AcceptanceRow[]>;
  getSettings(ownerKey: string): Promise<SettingsRow | null>;
  upsertSettings(s: SettingsRow): Promise<void>;
}

/** Shallow copy so callers never mutate stored rows. */
const clone = <T>(v: T): T => (v == null ? v : ({ ...(v as object) } as T));

/** In-memory staff repository (tests and demo mode). */
export class MemoryStaffRepository implements StaffRepository {
  users = new Map<string, StaffUserRow>();
  memberships = new Map<string, MembershipRow>();
  tokens = new Map<string, TokenRow>();
  sessions = new Map<string, SessionRow>();
  acceptances: AcceptanceRow[] = [];
  settings = new Map<string, SettingsRow>();
  async getUser(id: string) { return clone(this.users.get(id) ?? null); }
  async getUserByBidx(b: string) { return clone([...this.users.values()].find((u) => u.cedulaBidx === b) ?? null); }
  async getUserByEmail(e: string) { return clone([...this.users.values()].find((u) => u.email === e) ?? null); }
  async createUser(u: StaffUserRow) {
    if ([...this.users.values()].some((x) => x.cedulaBidx === u.cedulaBidx || x.email === u.email)) throw new Error("unique");
    this.users.set(u.id, { ...u });
  }
  async updateUser(id: string, p: Partial<StaffUserRow>) {
    const u = this.users.get(id);
    if (!u) return;
    if (p.email && [...this.users.values()].some((x) => x.id !== id && x.email === p.email)) throw new Error("unique");
    Object.assign(u, p);
  }
  async getMembership(id: string) { return clone(this.memberships.get(id) ?? null); }
  async listMemberships(q: { staffUserId?: string; ownerType?: string; ownerId?: string; status?: string }) {
    return [...this.memberships.values()]
      .filter((m) => (!q.staffUserId || m.staffUserId === q.staffUserId) && (!q.ownerType || m.ownerType === q.ownerType) && (!q.ownerId || m.ownerId === q.ownerId) && (!q.status || m.status === q.status))
      .map(clone);
  }
  async createMembership(m: MembershipRow) {
    if ([...this.memberships.values()].some((x) => x.staffUserId === m.staffUserId && x.ownerType === m.ownerType && x.ownerId === m.ownerId)) throw new Error("unique");
    this.memberships.set(m.id, { ...m });
  }
  async updateMembership(id: string, p: Partial<MembershipRow>) { const m = this.memberships.get(id); if (m) Object.assign(m, p); }
  async createToken(t: TokenRow) { this.tokens.set(t.id, { ...t }); }
  async getTokenByHash(h: string) { return clone([...this.tokens.values()].find((t) => t.tokenHash === h) ?? null); }
  async updateToken(id: string, p: Partial<TokenRow>) { const t = this.tokens.get(id); if (t) Object.assign(t, p); }
  async invalidateTokens(uid: string, purpose: TokenPurpose, mid?: string | null) {
    let n = 0;
    for (const t of this.tokens.values())
      if (t.staffUserId === uid && t.purpose === purpose && (mid === undefined || t.membershipId === mid) && !t.usedAt && !t.invalidatedAt) {
        t.invalidatedAt = new Date();
        n++;
      }
    return n;
  }
  async countTokensSince(uid: string, purpose: TokenPurpose, since: Date, mid?: string | null) {
    return [...this.tokens.values()].filter((t) => t.staffUserId === uid && t.purpose === purpose && (mid === undefined || t.membershipId === mid) && t.createdAt >= since).length;
  }
  async createSession(s: SessionRow) { this.sessions.set(s.id, { ...s }); }
  async getSession(id: string) { return clone(this.sessions.get(id) ?? null); }
  async updateSession(id: string, p: Partial<SessionRow>) { const s = this.sessions.get(id); if (s) Object.assign(s, p); }
  async listSessions(uid: string) { return [...this.sessions.values()].filter((s) => s.staffUserId === uid).map(clone); }
  async revokeSessions(uid: string, reason: string, exceptId?: string | null) {
    let n = 0;
    for (const s of this.sessions.values())
      if (s.staffUserId === uid && !s.revokedAt && s.id !== exceptId) {
        s.revokedAt = new Date();
        s.revokedReason = reason;
        n++;
      }
    return n;
  }
  async addAcceptance(a: AcceptanceRow) { this.acceptances.push({ ...a }); }
  async listAcceptances(uid: string) { return this.acceptances.filter((a) => a.staffUserId === uid).map(clone); }
  async getSettings(k: string) { return clone(this.settings.get(k) ?? null); }
  async upsertSettings(s: SettingsRow) { this.settings.set(s.ownerKey, { ...s }); }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Delegate = {
  findUnique(a: any): Promise<any>;
  findFirst(a: any): Promise<any>;
  findMany(a: any): Promise<any[]>;
  create(a: any): Promise<any>;
  update(a: any): Promise<any>;
  updateMany(a: any): Promise<{ count: number }>;
  count(a: any): Promise<number>;
  upsert(a: any): Promise<any>;
};
type Client = {
  staffUser: Delegate;
  staffMembership: Delegate;
  staffToken: Delegate;
  staffSession: Delegate;
  staffLegalAcceptance: Delegate;
  staffEntitySettings: Delegate;
};

/** Postgres staff repository. */
export class PrismaStaffRepository implements StaffRepository {
  constructor(private db: Client) {}
  getUser(id: string) { return this.db.staffUser.findUnique({ where: { id } }); }
  getUserByBidx(b: string) { return this.db.staffUser.findUnique({ where: { cedulaBidx: b } }); }
  getUserByEmail(e: string) { return this.db.staffUser.findUnique({ where: { email: e } }); }
  async createUser(u: StaffUserRow) { await this.db.staffUser.create({ data: u }); }
  async updateUser(id: string, p: Partial<StaffUserRow>) { await this.db.staffUser.update({ where: { id }, data: p }); }
  getMembership(id: string) { return this.db.staffMembership.findUnique({ where: { id } }); }
  listMemberships(q: { staffUserId?: string; ownerType?: string; ownerId?: string; status?: string }) {
    const where: Record<string, string> = {};
    for (const [k, v] of Object.entries(q)) if (v) where[k] = v;
    return this.db.staffMembership.findMany({ where, orderBy: { invitedAt: "asc" } });
  }
  async createMembership(m: MembershipRow) { await this.db.staffMembership.create({ data: m }); }
  async updateMembership(id: string, p: Partial<MembershipRow>) { await this.db.staffMembership.update({ where: { id }, data: p }); }
  async createToken(t: TokenRow) { await this.db.staffToken.create({ data: t }); }
  getTokenByHash(h: string) { return this.db.staffToken.findUnique({ where: { tokenHash: h } }); }
  async updateToken(id: string, p: Partial<TokenRow>) { await this.db.staffToken.update({ where: { id }, data: p }); }
  async invalidateTokens(uid: string, purpose: TokenPurpose, mid?: string | null) {
    const where: Record<string, unknown> = { staffUserId: uid, purpose, usedAt: null, invalidatedAt: null };
    if (mid !== undefined) where.membershipId = mid;
    return (await this.db.staffToken.updateMany({ where, data: { invalidatedAt: new Date() } })).count;
  }
  countTokensSince(uid: string, purpose: TokenPurpose, since: Date, mid?: string | null) {
    const where: Record<string, unknown> = { staffUserId: uid, purpose, createdAt: { gte: since } };
    if (mid !== undefined) where.membershipId = mid;
    return this.db.staffToken.count({ where });
  }
  async createSession(s: SessionRow) { await this.db.staffSession.create({ data: s }); }
  getSession(id: string) { return this.db.staffSession.findUnique({ where: { id } }); }
  async updateSession(id: string, p: Partial<SessionRow>) { await this.db.staffSession.update({ where: { id }, data: p }); }
  listSessions(uid: string) { return this.db.staffSession.findMany({ where: { staffUserId: uid }, orderBy: { createdAt: "desc" }, take: 200 }); }
  async revokeSessions(uid: string, reason: string, exceptId?: string | null) {
    const where: Record<string, unknown> = { staffUserId: uid, revokedAt: null };
    if (exceptId) where.id = { not: exceptId };
    return (await this.db.staffSession.updateMany({ where, data: { revokedAt: new Date(), revokedReason: reason } })).count;
  }
  async addAcceptance(a: AcceptanceRow) { await this.db.staffLegalAcceptance.create({ data: a }); }
  listAcceptances(uid: string) { return this.db.staffLegalAcceptance.findMany({ where: { staffUserId: uid }, orderBy: { acceptedAt: "asc" } }); }
  getSettings(k: string) { return this.db.staffEntitySettings.findUnique({ where: { ownerKey: k } }); }
  async upsertSettings(s: SettingsRow) {
    await this.db.staffEntitySettings.upsert({ where: { ownerKey: s.ownerKey }, create: s, update: { ownerIsProfessional: s.ownerIsProfessional, requireTotp: s.requireTotp, ...(s.signatureRequired === undefined ? {} : { signatureRequired: s.signatureRequired }) } });
  }
}

let repo: StaffRepository | null = null;
/** Current staff repository. */
export function getStaffRepository(): StaffRepository {
  if (!repo) {
    if (useFakeData) repo = new MemoryStaffRepository();
    else {
       
      const { prisma } = require("../../db/prisma") as typeof import("../../db/prisma");
      repo = new PrismaStaffRepository(prisma as unknown as Client);
    }
  }
  return repo;
}
/** Test hook: swaps the staff repository. */
export function setStaffRepositoryForTests(next?: StaffRepository): StaffRepository {
  repo = next ?? new MemoryStaffRepository();
  return repo;
}
