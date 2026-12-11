/** Auxiliares B3 — permission grants and access requests (Postgres in DB mode, memory otherwise). */
import { useFakeData } from "../../config/dataMode";

/** One permission grant held by a team membership. */
export type GrantRow = {
  id: string;
  membershipId: string;
  permission: string;
  /** Professionals of the entity this grant is limited to; empty = whole entity. */
  professionalIds: string[];
  /** "directo" | "con_aprobacion" (B6, critical permissions only). */
  mode: string;
  expiresAt: Date | null;
  grantedByType: string;
  grantedById: string;
  grantedAt: Date;
  revokedAt: Date | null;
  revokedByType: string | null;
  revokedById: string | null;
  /** "manual" | "expired" | "replaced" */
  revokedReason: string | null;
};
type RequestStatus = "pendiente" | "aprobada" | "rechazada";
type AccessRequestRow = {
  id: string;
  membershipId: string;
  permission: string;
  /** Staff-written reason: stored here only, never copied into the audit log. */
  reason: string;
  status: RequestStatus;
  createdAt: Date;
  resolvedAt: Date | null;
  resolvedByType: string | null;
  resolvedById: string | null;
  grantId: string | null;
};

interface PermissionRepository {
  listGrants(membershipIds: string[]): Promise<GrantRow[]>;
  createGrant(g: GrantRow): Promise<void>;
  revokeGrants(membershipId: string, permission: string, by: Pick<GrantRow, "revokedAt" | "revokedByType" | "revokedById" | "revokedReason">): Promise<void>;
  updateGrant(id: string, p: Partial<GrantRow>): Promise<void>;
  /** Live grants whose expiry passed (for the scheduled sweep). */
  dueExpired(now: Date, limit: number): Promise<GrantRow[]>;
  createRequest(r: AccessRequestRow): Promise<void>;
  getRequest(id: string): Promise<AccessRequestRow | null>;
  listRequests(membershipIds: string[]): Promise<AccessRequestRow[]>;
  updateRequest(id: string, p: Partial<AccessRequestRow>): Promise<void>;
}

/** Shallow copy so callers never mutate stored rows. */
const clone = <T>(v: T): T => (v == null ? v : ({ ...(v as object) } as T));
/** In-memory permission repository (tests and demo mode). */
export class MemoryPermissionRepository implements PermissionRepository {
  grants = new Map<string, GrantRow>();
  requests = new Map<string, AccessRequestRow>();
  async listGrants(ids: string[]) { return [...this.grants.values()].filter((g) => ids.includes(g.membershipId)).sort((a, b) => +a.grantedAt - +b.grantedAt).map(clone); }
  async createGrant(g: GrantRow) {
    // Synchronous write set: another caller can observe only the replaced set.
    for (const old of this.grants.values()) if (old.membershipId === g.membershipId && old.permission === g.permission && !old.revokedAt)
      Object.assign(old, { revokedAt: g.grantedAt, revokedByType: g.grantedByType, revokedById: g.grantedById, revokedReason: "replaced" });
    this.grants.set(g.id, { ...g, professionalIds: [...g.professionalIds] });
  }
  async revokeGrants(membershipId: string, permission: string, by: Pick<GrantRow, "revokedAt" | "revokedByType" | "revokedById" | "revokedReason">) {
    for (const g of this.grants.values()) if (g.membershipId === membershipId && g.permission === permission && !g.revokedAt) Object.assign(g, by);
  }
  async updateGrant(id: string, p: Partial<GrantRow>) { const g = this.grants.get(id); if (g) Object.assign(g, p); }
  async dueExpired(now: Date, limit: number) { return [...this.grants.values()].filter((g) => !g.revokedAt && g.expiresAt && g.expiresAt <= now).slice(0, limit).map(clone); }
  async createRequest(r: AccessRequestRow) { this.requests.set(r.id, { ...r }); }
  async getRequest(id: string) { return clone(this.requests.get(id) ?? null); }
  async listRequests(ids: string[]) { return [...this.requests.values()].filter((r) => ids.includes(r.membershipId)).sort((a, b) => +a.createdAt - +b.createdAt).map(clone); }
  async updateRequest(id: string, p: Partial<AccessRequestRow>) { const r = this.requests.get(id); if (r) Object.assign(r, p); }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Delegate = { findUnique(a: any): Promise<any>; findMany(a: any): Promise<any[]>; create(a: any): Promise<any>; update(a: any): Promise<any> };
type Client = { staffPermissionGrant: Delegate & { updateMany(a: any): Promise<any> }; staffAccessRequest: Delegate;
  $queryRaw: any; $transaction<T>(fn: (tx: Client) => Promise<T>): Promise<T> };
/** Postgres permission repository. */
export class PrismaPermissionRepository implements PermissionRepository {
  constructor(private db: Client) {}
  listGrants(ids: string[]) { return this.db.staffPermissionGrant.findMany({ where: { membershipId: { in: ids } }, orderBy: { grantedAt: "asc" } }); }
  async createGrant(g: GrantRow) {
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM staff_memberships WHERE id = ${g.membershipId} FOR UPDATE`;
      await tx.staffPermissionGrant.updateMany({ where: { membershipId: g.membershipId, permission: g.permission, revokedAt: null },
        data: { revokedAt: g.grantedAt, revokedByType: g.grantedByType, revokedById: g.grantedById, revokedReason: "replaced" } });
      await tx.staffPermissionGrant.create({ data: g });
    });
  }
  async revokeGrants(membershipId: string, permission: string, by: Pick<GrantRow, "revokedAt" | "revokedByType" | "revokedById" | "revokedReason">) {
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM staff_memberships WHERE id = ${membershipId} FOR UPDATE`;
      await tx.staffPermissionGrant.updateMany({ where: { membershipId, permission, revokedAt: null }, data: by });
    });
  }
  async updateGrant(id: string, p: Partial<GrantRow>) { await this.db.staffPermissionGrant.update({ where: { id }, data: p }); }
  dueExpired(now: Date, limit: number) { return this.db.staffPermissionGrant.findMany({ where: { revokedAt: null, expiresAt: { lte: now } }, take: limit }); }
  async createRequest(r: AccessRequestRow) { await this.db.staffAccessRequest.create({ data: r }); }
  getRequest(id: string) { return this.db.staffAccessRequest.findUnique({ where: { id } }); }
  listRequests(ids: string[]) { return this.db.staffAccessRequest.findMany({ where: { membershipId: { in: ids } }, orderBy: { createdAt: "asc" } }); }
  async updateRequest(id: string, p: Partial<AccessRequestRow>) { await this.db.staffAccessRequest.update({ where: { id }, data: p }); }
}

let repo: PermissionRepository | null = null;
/** Current permission repository. */
export function getPermissionRepository(): PermissionRepository {
  if (!repo) {
    if (useFakeData) repo = new MemoryPermissionRepository();
    else {
       
      const { prisma } = require("../../db/prisma") as typeof import("../../db/prisma");
      repo = new PrismaPermissionRepository(prisma as unknown as Client);
    }
  }
  return repo;
}
/** Test hook: swaps the permission repository. */
export function setPermissionRepositoryForTests(next?: PermissionRepository): PermissionRepository {
  repo = next ?? new MemoryPermissionRepository();
  return repo;
}
