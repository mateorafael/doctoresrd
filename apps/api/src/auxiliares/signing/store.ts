/** Auxiliares B4 — signing storage (memory in fake mode/tests, Postgres otherwise). */
import { getRecordStore, MemoryRecordRepository, PrismaRecordRepository, withRecordRepository, type RecordPrisma } from "../../data/recordStore";
import { withRecordCommitEffects } from "../../data/recordCommitEffects";
import { useFakeData } from "../../config/dataMode";

/** Verification state of a facility signer. */
export type SignerStatus = "pendiente_verificacion" | "verificado" | "rechazado" | "inactivo";
/** A professional allowed to sign for a pharmacy or laboratory. */
export type SignerRow = {
  id: string;
  ownerType: string;
  ownerId: string;
  membershipId: string | null;
  displayName: string;
  credentialLabel: string;
  credentialNumber: string;
  status: SignerStatus;
  createdAt: Date;
  createdByType: string;
  createdById: string;
  verifiedAt: Date | null;
  verifiedById: string | null;
  deactivatedAt: Date | null;
};
/** Lifecycle of a prepared document. */
export type DocStatus = "borrador" | "pendiente_firma" | "firmado" | "descartado";
/** A document prepared by an auxiliar (or owner) waiting to be signed. */
export type DocRow = {
  id: string;
  docType: string;
  schemaVersion: number;
  ownerType: string;
  ownerId: string;
  patientId: string;
  status: DocStatus;
  content: Record<string, unknown>;
  assignedSigner: string | null;
  preparedByType: string;
  preparedById: string;
  preparedMembershipId: string | null;
  createdAt: Date;
  updatedAt: Date;
  submittedAt: Date | null;
  signedAt: Date | null;
  materializedEntryId: string | null;
};
/** A completed signature, linked to the EMR entry it produced. */
export type SignatureRow = {
  id: string;
  documentId: string;
  docType: string;
  schemaVersion: number;
  signerRef: string;
  signerName: string;
  credentialLabel: string;
  credentialNumber: string;
  sha256: string;
  signedContent: Record<string, unknown>;
  signedAt: Date;
  ipHash: string | null;
  batchId: string | null;
  voidedAt: Date | null;
  voidReason: string | null;
  voidedByRef: string | null;
};

/** Storage contract for signers, documents and signatures. */
export interface SigningRepository {
  /** Locks this document and commits clinical entry, signature and final status together. */
  withDocumentTransaction<T>(id: string, fn: (repo: SigningRepository) => Promise<T>): Promise<T>;
  createSigner(s: SignerRow): Promise<void>;
  getSigner(id: string): Promise<SignerRow | null>;
  listSigners(q: { ownerType?: string; ownerId?: string; status?: SignerStatus; membershipId?: string }): Promise<SignerRow[]>;
  updateSigner(id: string, p: Partial<SignerRow>): Promise<void>;
  createDoc(d: DocRow): Promise<void>;
  getDoc(id: string): Promise<DocRow | null>;
  listDocs(q: { ownerType: string; ownerId: string; status?: DocStatus; assignedSigner?: string; preparedMembershipId?: string }): Promise<DocRow[]>;
  /** Compare-and-set on status: returns false when the status was no longer `expect`. */
  updateDoc(id: string, expect: DocStatus, p: Partial<DocRow>): Promise<boolean>;
  createSignature(s: SignatureRow): Promise<void>;
  listSignatures(documentId: string): Promise<SignatureRow[]>;
  /** Voids once (false if already voided). */
  voidSignature(id: string, p: { voidedAt: Date; voidReason: string; voidedByRef: string }): Promise<boolean>;
  /** Admin full-user purge (inside its transaction). */
  purge(patientIds: string[], ownerIds: string[], tx?: unknown): Promise<number>;
}

/** Deep copy (structuredClone) for the in-memory store. */
const copy = <T>(v: T): T => structuredClone(v);
/** True when a row matches every defined key of the query. */
const match = (row: Record<string, unknown>, q: Record<string, unknown>) => Object.entries(q).every(([k, v]) => v === undefined || row[k] === v);

/** In-memory signing repository (tests and demo mode). */
export class MemorySigningRepository implements SigningRepository {
  signers: SignerRow[] = [];
  docs: DocRow[] = [];
  sigs: SignatureRow[] = [];
  private chain: Promise<unknown> = Promise.resolve();
  withDocumentTransaction<T>(id: string, fn: (repo: SigningRepository) => Promise<T>): Promise<T> {
    const run = this.chain.then(() => withRecordCommitEffects(async () => {
      const records = getRecordStore();
      if (!(records instanceof MemoryRecordRepository)) throw new Error("signing requires a shared clinical transaction");
      const before = copy({ doc: this.docs.find((d) => d.id === id), sigs: this.sigs.filter((s) => s.documentId === id) });
      try { return await records.atomic(() => fn(this)); }
      catch (e) {
        const i = this.docs.findIndex((d) => d.id === id);
        if (i >= 0 && before.doc) this.docs[i] = before.doc;
        this.sigs = [...this.sigs.filter((s) => s.documentId !== id), ...before.sigs];
        throw e;
      }
    }));
    this.chain = run.catch(() => undefined);
    return run;
  }
  async createSigner(s: SignerRow) { this.signers.push(copy(s)); }
  async getSigner(id: string) { const s = this.signers.find((x) => x.id === id); return s ? copy(s) : null; }
  async listSigners(q: Record<string, unknown>) { return this.signers.filter((s) => match(s, q)).map(copy); }
  async updateSigner(id: string, p: Partial<SignerRow>) { const s = this.signers.find((x) => x.id === id); if (s) Object.assign(s, copy(p)); }
  async createDoc(d: DocRow) { this.docs.push(copy(d)); }
  async getDoc(id: string) { const d = this.docs.find((x) => x.id === id); return d ? copy(d) : null; }
  async listDocs(q: Record<string, unknown>) {
    return this.docs.filter((d) => match(d, q)).sort((a, b) => +b.updatedAt - +a.updatedAt).slice(0, 200).map(copy);
  }
  async updateDoc(id: string, expect: DocStatus, p: Partial<DocRow>) {
    const d = this.docs.find((x) => x.id === id);
    if (!d || d.status !== expect) return false;
    if (d.status === "firmado" && (p.content !== undefined || (p.status && !["firmado", "borrador"].includes(p.status)))) throw new Error("signable_documents: signed content is immutable");
    Object.assign(d, copy(p), { updatedAt: new Date() });
    return true;
  }
  async createSignature(s: SignatureRow) { this.sigs.push(copy(s)); }
  async listSignatures(documentId: string) { return this.sigs.filter((s) => s.documentId === documentId).sort((a, b) => +a.signedAt - +b.signedAt).map(copy); }
  async voidSignature(id: string, p: { voidedAt: Date; voidReason: string; voidedByRef: string }) {
    const s = this.sigs.find((x) => x.id === id);
    if (!s || s.voidedAt) return false;
    Object.assign(s, p);
    return true;
  }
  async purge(patientIds: string[], ownerIds: string[]) {
    const gone = new Set(this.docs.filter((d) => patientIds.includes(d.patientId) || ownerIds.includes(d.ownerId)).map((d) => d.id));
    this.docs = this.docs.filter((d) => !gone.has(d.id));
    this.sigs = this.sigs.filter((s) => !gone.has(s.documentId));
    this.signers = this.signers.filter((s) => !ownerIds.includes(s.ownerId));
    return gone.size;
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Delegate = { create(a: any): Promise<any>; findUnique(a: any): Promise<any>; findMany(a: any): Promise<any[]>; update(a: any): Promise<any>; updateMany(a: any): Promise<{ count: number }>; deleteMany(a: any): Promise<{ count: number }> };
type Client = {
  facilitySigner: Delegate; signableDocument: Delegate; documentSignature: Delegate;
  $transaction?<T>(fn: (tx: Client) => Promise<T>): Promise<T>;
  $queryRawUnsafe?(sql: string, ...args: unknown[]): Promise<unknown>;
};
/** Drops undefined keys so Prisma does not filter on them. */
const where = (q: Record<string, unknown>) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined));

/** Postgres signing repository. */
export class PrismaSigningRepository implements SigningRepository {
  constructor(private db: Client) {}
  async withDocumentTransaction<T>(id: string, fn: (repo: SigningRepository) => Promise<T>): Promise<T> {
    if (!this.db.$transaction) throw new Error("signing requires a database transaction");
    return withRecordCommitEffects(() => this.db.$transaction!(async (tx) => {
      if (!tx.$queryRawUnsafe) throw new Error("signing requires a document row lock");
      await tx.$queryRawUnsafe('SELECT id FROM signable_documents WHERE id = $1 FOR UPDATE', id);
      // Clinical handlers retain their amendment/dispatch locks and audit writes,
      // but nested transaction callbacks use THIS transaction, not a second commit.
      const clinical = new Proxy(tx, { get(target, prop) {
        if (prop === "$transaction") return (cb: (db: Client) => Promise<unknown>) => cb(tx);
        return Reflect.get(target, prop);
      } });
      return withRecordRepository(new PrismaRecordRepository(clinical as unknown as RecordPrisma), () => fn(new PrismaSigningRepository(tx)));
    }));
  }
  async createSigner(s: SignerRow) { await this.db.facilitySigner.create({ data: s }); }
  getSigner(id: string) { return this.db.facilitySigner.findUnique({ where: { id } }); }
  listSigners(q: Record<string, unknown>) { return this.db.facilitySigner.findMany({ where: where(q), orderBy: { createdAt: "asc" } }); }
  async updateSigner(id: string, p: Partial<SignerRow>) { await this.db.facilitySigner.update({ where: { id }, data: p }); }
  async createDoc(d: DocRow) { await this.db.signableDocument.create({ data: d }); }
  getDoc(id: string) { return this.db.signableDocument.findUnique({ where: { id } }); }
  listDocs(q: Record<string, unknown>) { return this.db.signableDocument.findMany({ where: where(q), orderBy: { updatedAt: "desc" }, take: 200 }); }
  async updateDoc(id: string, expect: DocStatus, p: Partial<DocRow>) {
    return (await this.db.signableDocument.updateMany({ where: { id, status: expect }, data: p })).count === 1;
  }
  async createSignature(s: SignatureRow) { await this.db.documentSignature.create({ data: s }); }
  listSignatures(documentId: string) { return this.db.documentSignature.findMany({ where: { documentId }, orderBy: { signedAt: "asc" } }); }
  async voidSignature(id: string, p: { voidedAt: Date; voidReason: string; voidedByRef: string }) {
    return (await this.db.documentSignature.updateMany({ where: { id, voidedAt: null }, data: p })).count === 1;
  }
  async purge(patientIds: string[], ownerIds: string[], tx?: unknown) {
    const db = (tx as Client | undefined) ?? this.db;
    const docs = await db.signableDocument.findMany({ where: { OR: [{ patientId: { in: patientIds } }, { ownerId: { in: ownerIds } }] }, select: { id: true } });
    const ids = docs.map((d: { id: string }) => d.id);
    if (ids.length) await db.documentSignature.deleteMany({ where: { documentId: { in: ids } } });
    if (ids.length) await db.signableDocument.deleteMany({ where: { id: { in: ids } } });
    if (ownerIds.length) await db.facilitySigner.deleteMany({ where: { ownerId: { in: ownerIds } } });
    return ids.length;
  }
}

let repo: SigningRepository | null = null;
/** Current signing repository. */
export function getSigningRepository(): SigningRepository {
  if (!repo) {
    if (useFakeData) repo = new MemorySigningRepository();
    else {
       
      const { prisma } = require("../../db/prisma") as typeof import("../../db/prisma");
      repo = new PrismaSigningRepository(prisma as unknown as Client);
    }
  }
  return repo;
}
/** Test hook: swaps the signing repository. */
export function setSigningRepositoryForTests(next?: SigningRepository): SigningRepository {
  repo = next ?? new MemorySigningRepository();
  return repo;
}
