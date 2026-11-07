/** Auxiliares B6 — critical action requests awaiting a professional's approval (Postgres in DB mode, memory otherwise). */
import { useFakeData } from "../../config/dataMode";

export type ActionStatus = "pendiente" | "ejecutando" | "aprobada" | "rechazada" | "expirada" | "fallida";
export type ActionRequestRow = {
  id: string;
  membershipId: string;
  ownerType: string;
  ownerId: string;
  permission: string;
  actionType: string;
  /** Exactly what was requested (ids, permission keys, dates). Frozen by a DB trigger. */
  payload: Record<string, unknown>;
  /** sha256(canonical payload) at request time. */
  payloadHash: string;
  /** sha256 of the affected state at request time; if it changed, approval is refused. */
  stateHash: string;
  status: ActionStatus;
  createdAt: Date;
  expiresAt: Date;
  resolvedAt: Date | null;
  resolvedByType: string | null;
  resolvedById: string | null;
  resultCode: string | null;
};

export interface ApprovalRepository {
  create(r: ActionRequestRow): Promise<void>;
  get(id: string): Promise<ActionRequestRow | null>;
  list(where: { ownerType?: string; ownerId?: string; membershipId?: string; status?: ActionStatus }): Promise<ActionRequestRow[]>;
  /** Compare-and-set: claim pending once, then finalize only the executing request. */
  resolve(id: string, p: Pick<ActionRequestRow, "status" | "resolvedAt" | "resolvedByType" | "resolvedById" | "resultCode">, expect?: ActionStatus): Promise<boolean>;
  dueExpired(now: Date, limit: number): Promise<ActionRequestRow[]>;
}

const clone = (r: ActionRequestRow | undefined | null) => (r ? { ...r, payload: JSON.parse(JSON.stringify(r.payload)) } : null);
export class MemoryApprovalRepository implements ApprovalRepository {
  rows = new Map<string, ActionRequestRow>();
  async create(r: ActionRequestRow) { this.rows.set(r.id, clone(r)!); }
  async get(id: string) { return clone(this.rows.get(id)); }
  async list(w: { ownerType?: string; ownerId?: string; membershipId?: string; status?: ActionStatus }) {
    return [...this.rows.values()]
      .filter((r) => (!w.ownerType || r.ownerType === w.ownerType) && (!w.ownerId || r.ownerId === w.ownerId) && (!w.membershipId || r.membershipId === w.membershipId) && (!w.status || r.status === w.status))
      .sort((a, b) => +a.createdAt - +b.createdAt).map((r) => clone(r)!);
  }
  async resolve(id: string, p: Pick<ActionRequestRow, "status" | "resolvedAt" | "resolvedByType" | "resolvedById" | "resultCode">, expect: ActionStatus = "pendiente") {
    const r = this.rows.get(id);
    if (!r || r.status !== expect) return false;
    Object.assign(r, p);
    return true;
  }
  async dueExpired(now: Date, limit: number) { return [...this.rows.values()].filter((r) => r.status === "pendiente" && r.expiresAt <= now).slice(0, limit).map((r) => clone(r)!); }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Delegate = { findUnique(a: any): Promise<any>; findMany(a: any): Promise<any[]>; create(a: any): Promise<any>; updateMany(a: any): Promise<{ count: number }> };
type Client = { staffActionRequest: Delegate };
export class PrismaApprovalRepository implements ApprovalRepository {
  constructor(private db: Client) {}
  async create(r: ActionRequestRow) { await this.db.staffActionRequest.create({ data: r }); }
  get(id: string) { return this.db.staffActionRequest.findUnique({ where: { id } }); }
  list(w: { ownerType?: string; ownerId?: string; membershipId?: string; status?: ActionStatus }) {
    const where: Record<string, unknown> = {};
    for (const k of ["ownerType", "ownerId", "membershipId", "status"] as const) if (w[k]) where[k] = w[k];
    return this.db.staffActionRequest.findMany({ where, orderBy: { createdAt: "asc" }, take: 500 });
  }
  async resolve(id: string, p: Pick<ActionRequestRow, "status" | "resolvedAt" | "resolvedByType" | "resolvedById" | "resultCode">, expect: ActionStatus = "pendiente") {
    return (await this.db.staffActionRequest.updateMany({ where: { id, status: expect }, data: p })).count === 1;
  }
  dueExpired(now: Date, limit: number) { return this.db.staffActionRequest.findMany({ where: { status: "pendiente", expiresAt: { lte: now } }, take: limit }); }
}

let repo: ApprovalRepository | null = null;
export function getApprovalRepository(): ApprovalRepository {
  if (!repo) {
    if (useFakeData) repo = new MemoryApprovalRepository();
    else {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { prisma } = require("../../db/prisma") as typeof import("../../db/prisma");
      repo = new PrismaApprovalRepository(prisma as unknown as Client);
    }
  }
  return repo;
}
export function setApprovalRepositoryForTests(next?: ApprovalRepository): ApprovalRepository {
  repo = next ?? new MemoryApprovalRepository();
  return repo;
}
