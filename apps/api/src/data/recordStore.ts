/**
 * Electronic medical record (EMR) storage: entries, attachments and pharmacy/lab
 * alerts.
 *
 * Entries are immutable once signed: a correction is a new entry that points to
 * the original (only the signer can correct their own entry), and a corrected
 * prescription that was already dispensed is marked "Anulada" and the pharmacy
 * that dispensed it gets an alert. Memory and Postgres implementations share
 * the RecordRepository contract.
 */
import { AsyncLocalStorage } from "node:async_hooks";
/**
 * EMR phase 2 — medical record entries (expediente) and their attachments.
 *
 * Like the access log, NOT part of the in-memory cache (data/persistence):
 * clinical data is read from / written to Postgres on demand
 * (medical_record_entries + record_attachments, both append-only by trigger).
 * Fake mode keeps everything in memory, seeded with a few demo entries.
 *
 * An add and its access_logs row are written together: in database mode in ONE
 * transaction (both or neither); in memory the log row is appended first and a
 * failure aborts the add. Nothing here ever deletes an entry; the only update
 * is the one-time pharmacy dispense of a prescription (fulfill), enforced here
 * AND by the database trigger.
 *
 * Phase 4: correcting a DISPENSED prescription is allowed and voids it ("Anulada"):
 * the correction, its record.add audit row, a prescription.void audit row and an
 * alert for the dispensing pharmacy (facility_alerts) are written together — in
 * one transaction in the database, or not at all.
 */
import {
  compareEntriesNewestFirst,
  type AccountRole,
  type FacilityAlert,
  type LabResultsLink,
  type RecordAttachmentMeta,
  type RecordEntry,
  type RecordEntryData,
  type RecordEntryType,
} from "@doctoresrd/shared";
import { seedDemoInMemory, useFakeData } from "../config/dataMode";
import { ANON_FACILITY_NAME, type PurgeSpec, type RecordPurgeCounts } from "./userPurge";
import { getAccessLog, toAccessLogEntry, type AccessLogInput } from "./accessLog";
import { newEntityId } from "./ids";

/** An uploaded file to attach to an entry. */
export type NewAttachment = { fileName: string; mimeType: string; data: Buffer };

/** Everything needed to create a record entry. */
export type NewEntryInput = {
  /** Pre-generated (newRecordEntryId) so the audit row can name it. */
  id: string;
  patientId: string;
  type: RecordEntryType;
  title: string;
  body: string;
  occurredAt: string;
  authorType: AccountRole;
  authorId: string;
  signedByName: string;
  signedByCredential: string | null;
  institution: string | null;
  data: RecordEntryData;
  amendsEntryId: string | null;
  createdAt?: string;
};

type FulfillInput = {
  facilityId: string;
  name: string;
  at: string;
  labResults?: LabResultsLink | null;
  /** Prescriptions: optional dispensed quantity per medication (index in `medications`). Additive. */
  quantities?: { index: number; quantity: number }[];
};

/** Why a dispense was refused (thrown as `{ code }`). */
type FulfillRefusal = "ENTRY_NOT_FOUND" | "NOT_A_PRESCRIPTION" | "PRESCRIPTION_CORRECTED" | "ALREADY_DISPENSED";

/** Raised when a prescription/lab order can no longer be fulfilled (already dispensed, voided…). */
export class FulfillError extends Error {
  constructor(readonly code: FulfillRefusal, readonly entry: RecordEntry | null) {
    super(code);
  }
}

/**
 * What a correction needs in case it voids a dispensed receta: snapshots for the
 * pharmacy alert and the extra audit row (action prescription.void).
 */
type VoidContext = {
  patientName: string;
  patientCedulaMasked: string;
  doctorName: string;
  /** Built for the voided original (entity record:<originalId>). */
  voidAudit: AccessLogInput;
};

/** Result of creating an entry: the entry plus any alerts it triggered. */
export type CreateResult = {
  entry: RecordEntry;
  /** Set when the correction voided a dispensed prescription (the pharmacy was alerted). */
  voidAlert: FacilityAlert | null;
};

/** A correction would void a dispensed receta but no VoidContext was given: refused (fail closed). */
export class VoidContextRequiredError extends Error {
  readonly code = "VOID_CONTEXT_REQUIRED";
  constructor() {
    super("VOID_CONTEXT_REQUIRED");
  }
}

/** The original is a dispensed prescription with a known pharmacy: correcting it voids it. */
function voidsDispensed(orig: Pick<RecordEntry, "type" | "fulfilledAt" | "fulfilledByFacilityId"> | null | undefined): boolean {
  return Boolean(orig && orig.type === "prescription" && orig.fulfilledAt && orig.fulfilledByFacilityId);
}

/** Builds the alert sent to a pharmacy/lab when an entry they fulfilled is corrected. */
function buildAlert(
  id: string,
  orig: Pick<RecordEntry, "id" | "title" | "fulfilledAt" | "fulfilledByFacilityId" | "patientId">,
  correction: Pick<RecordEntry, "id" | "title">,
  ctx: VoidContext,
  createdAt: string
): FacilityAlert {
  return {
    id,
    facilityId: orig.fulfilledByFacilityId!,
    kind: "prescription_voided",
    patientId: orig.patientId,
    patientName: ctx.patientName,
    patientCedulaMasked: ctx.patientCedulaMasked,
    entryId: orig.id,
    correctionEntryId: correction.id,
    originalTitle: orig.title,
    correctionTitle: correction.title,
    doctorName: ctx.doctorName,
    dispensedAt: orig.fulfilledAt ?? null,
    createdAt,
    readAt: null,
  };
}

/** Why an entry cannot be fulfilled (null when it can). */
function refusalFor(e: RecordEntry | null): FulfillRefusal | null {
  if (!e) return "ENTRY_NOT_FOUND";
  if (e.type !== "prescription" && e.type !== "lab_order") return "NOT_A_PRESCRIPTION";
  if (e.fulfilledAt) return "ALREADY_DISPENSED";
  if (e.amendedByEntryIds.length) return "PRESCRIPTION_CORRECTED";
  return null;
}

type StoredAttachment = RecordAttachmentMeta & { entryId: string; data: Buffer };

interface RecordRepository {
  readonly storage: "memory" | "database";
  /** Entries of these types (or all), newest first, with amendedByEntryIds filled in. */
  listForPatient(patientId: string, types: readonly RecordEntryType[] | "all"): Promise<RecordEntry[]>;
  get(id: string): Promise<RecordEntry | null>;
  /**
   * Creates the entry + attachments and writes `audit` atomically. A correction
   * of a dispensed prescription also writes `voidCtx.voidAudit` and the pharmacy
   * alert in the same unit (VoidContextRequiredError without a voidCtx).
   */
  create(input: NewEntryInput, attachments: NewAttachment[], audit: AccessLogInput, voidCtx?: VoidContext): Promise<CreateResult>;
  /** Alerts for this pharmacy / lab, newest first. */
  listAlerts(facilityId: string, limit: number): Promise<FacilityAlert[]>;
  /**
   * Marks the facility's alert read (once) and writes `audit` with it. Returns
   * the alert (already-read ones unchanged), or null if it isn't theirs.
   */
  markAlertRead(alertId: string, facilityId: string, audit: AccessLogInput): Promise<FacilityAlert | null>;
  getAttachment(id: string): Promise<StoredAttachment | null>;
  /**
   * Marks a prescription as dispensed by a pharmacy, EXACTLY once (atomic: of two
   * concurrent calls one wins, the other gets ALREADY_DISPENSED) and writes
   * `audit` with it (both or neither). Throws FulfillError when refused.
   */
  fulfill(entryId: string, by: FulfillInput, audit: AccessLogInput): Promise<RecordEntry>;
  /**
   * Admin "Eliminar usuario completamente": removes the deleted patients' whole
   * record and everything the deleted authors wrote (attachments, alerts, amend
   * links included) and anonymizes pharmacy / lab fulfilment markers. `tx` = the
   * purge's Prisma transaction (database mode).
   */
  purgeUsers(spec: PurgeSpec, tx?: unknown): Promise<RecordPurgeCounts>;
}

/** New record entry id. */
export function newRecordEntryId(): string {
  return newEntityId("rec");
}

/** Attaches each entry's corrections so the UI can show "Corregida" chains. */
function withAmendments(entries: RecordEntry[]): RecordEntry[] {
  const by = new Map<string, string[]>();
  const oldestFirst = [...entries].sort((a, b) => -compareEntriesNewestFirst(a, b));
  for (const e of oldestFirst) {
    if (!e.amendsEntryId) continue;
    const list = by.get(e.amendsEntryId) ?? [];
    list.push(e.id);
    by.set(e.amendsEntryId, list);
  }
  return entries
    .map((e) => ({ ...e, amendedByEntryIds: by.get(e.id) ?? [] }))
    .sort(compareEntriesNewestFirst);
}

/* ------------------------------------------------------------------ */
/* Memory (fake mode, tests)                                           */
/* ------------------------------------------------------------------ */

type MemEntry = Omit<RecordEntry, "amendedByEntryIds">;

/** In-memory EMR repository (tests and demo mode). */
export class MemoryRecordRepository implements RecordRepository {
  /** Optional per-medication dispensed quantities (entryId → list). */
  readonly dispensed = new Map<string, { index: number; quantity: number }[]>();
  readonly storage = "memory" as const;
  private entries: MemEntry[] = [];
  private files = new Map<string, StoredAttachment>();
  private alerts: FacilityAlert[] = [];

  /** Isolated fake-mode write set: rollback must not erase unrelated requests. */
  async atomic<T>(fn: () => Promise<T>): Promise<T> {
    const before = structuredClone({ entries: this.entries, files: this.files, alerts: this.alerts, dispensed: this.dispensed });
    const shadow = new MemoryRecordRepository();
    shadow.entries = before.entries; shadow.files = before.files; shadow.alerts = before.alerts;
    for (const [id, value] of before.dispensed) shadow.dispensed.set(id, value);
    const baseEntries = new Map(this.entries.map((e) => [e.id, JSON.stringify(e)]));
    const baseAlerts = new Map(this.alerts.map((e) => [e.id, JSON.stringify(e)]));
    const baseFiles = new Set(this.files.keys());
    const value = await withRecordRepository(shadow, fn);
    // Fail closed if another request amended/dispensed a row read by this write.
    for (const [id, json] of baseEntries)
      if (JSON.stringify(this.entries.find((e) => e.id === id)) !== json) throw new Error("clinical transaction conflict");
    for (const [id, json] of baseAlerts)
      if (JSON.stringify(this.alerts.find((e) => e.id === id)) !== json) throw new Error("clinical transaction conflict");
    const changed = shadow.entries.filter((e) => JSON.stringify(e) !== baseEntries.get(e.id));
    const targets = new Set(changed.flatMap((e) => [e.id, ...(e.amendsEntryId ? [e.amendsEntryId] : [])]));
    if (this.entries.some((e) => !baseEntries.has(e.id) && (targets.has(e.id) || (e.amendsEntryId && targets.has(e.amendsEntryId)))))
      throw new Error("clinical transaction conflict");
    // No awaits during commit. Preserve entries/files/alerts created by others.
    for (const e of changed) {
      const i = this.entries.findIndex((x) => x.id === e.id);
      if (i < 0) this.entries.push(e); else this.entries[i] = e;
    }
    for (const [id, file] of shadow.files) if (!baseFiles.has(id)) this.files.set(id, file);
    for (const alert of shadow.alerts) if (JSON.stringify(alert) !== baseAlerts.get(alert.id)) {
      const i = this.alerts.findIndex((x) => x.id === alert.id);
      if (i < 0) this.alerts.push(alert); else this.alerts[i] = alert;
    }
    for (const [id, quantities] of shadow.dispensed)
      if (JSON.stringify(quantities) !== JSON.stringify(before.dispensed.get(id))) this.dispensed.set(id, quantities);
    return value;
  }

  async listForPatient(patientId: string, types: readonly RecordEntryType[] | "all"): Promise<RecordEntry[]> {
    const rows = this.entries.filter((e) => e.patientId === patientId && (types === "all" || types.includes(e.type)));
    return withAmendments(rows.map((e) => clone(e) as RecordEntry));
  }

  async get(id: string): Promise<RecordEntry | null> {
    const e = this.entries.find((x) => x.id === id);
    if (!e) return null;
    const siblings = await this.listForPatient(e.patientId, [e.type]);
    return siblings.find((x) => x.id === id) ?? null;
  }

  async create(input: NewEntryInput, attachments: NewAttachment[], audit: AccessLogInput, voidCtx?: VoidContext): Promise<CreateResult> {
    // Audit first: if it can't be written the entry is not created.
    await getAccessLog().append(audit);
    // A dispense may land during any await: re-check until the state is stable,
    // then insert synchronously (no await between the last check and the insert).
    let voidLogged = false;
    for (;;) {
      const orig = input.amendsEntryId ? this.entries.find((x) => x.id === input.amendsEntryId) : undefined;
      if (voidsDispensed(orig) && !voidLogged) {
        if (!voidCtx) throw new VoidContextRequiredError();
        await getAccessLog().append(voidCtx.voidAudit);
        voidLogged = true;
        continue;
      }
      const entry = this.insert(input, attachments);
      let voidAlert: FacilityAlert | null = null;
      if (orig && voidsDispensed(orig) && voidCtx) {
        voidAlert = buildAlert(newEntityId("alr"), orig as RecordEntry, entry, voidCtx, new Date().toISOString());
        this.alerts.push(Object.freeze({ ...voidAlert }));
      }
      return { entry, voidAlert };
    }
  }

  async listAlerts(facilityId: string, limit: number): Promise<FacilityAlert[]> {
    return this.alerts
      .filter((a) => a.facilityId === facilityId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map((a) => ({ ...a }));
  }

  async markAlertRead(alertId: string, facilityId: string, audit: AccessLogInput): Promise<FacilityAlert | null> {
    const found = this.alerts.find((a) => a.id === alertId && a.facilityId === facilityId);
    if (!found) return null;
    if (found.readAt) return { ...found };
    await getAccessLog().append(audit);
    const i = this.alerts.findIndex((a) => a.id === alertId);
    const cur = this.alerts[i]!;
    if (cur.readAt) return { ...cur };
    const next = Object.freeze({ ...cur, readAt: new Date().toISOString() });
    this.alerts[i] = next;
    return { ...next };
  }

  async fulfill(entryId: string, by: FulfillInput, audit: AccessLogInput): Promise<RecordEntry> {
    // Synchronous check-and-claim (no await in between), so of concurrent calls
    // exactly one wins; the claim is released if the audit row can't be written.
    const i = this.entries.findIndex((x) => x.id === entryId);
    const original = i >= 0 ? this.entries[i]! : null;
    const amended = this.entries.some((x) => x.amendsEntryId === entryId);
    const refusal: FulfillRefusal | null = !original
      ? "ENTRY_NOT_FOUND"
      : original.type !== "prescription" && original.type !== "lab_order"
        ? "NOT_A_PRESCRIPTION"
        : original.fulfilledAt
          ? "ALREADY_DISPENSED"
          : amended
            ? "PRESCRIPTION_CORRECTED"
            : null;
    if (refusal) throw new FulfillError(refusal, await this.get(entryId));
    const claimed = Object.freeze({
      ...clone(original!),
      fulfilledAt: by.at,
      fulfilledByFacilityId: by.facilityId,
      fulfilledByName: by.name,
      labResults: original!.type === "lab_order" ? (by.labResults ?? null) : null,
    }) as MemEntry;
    this.entries[i] = claimed;
    if (by.quantities?.length) this.dispensed.set(entryId, by.quantities.map((q) => ({ ...q })));
    try {
      await getAccessLog().append(audit);
    } catch (err) {
      const j = this.entries.indexOf(claimed);
      if (j >= 0) this.entries[j] = original!;
      throw err;
    }
    return (await this.get(entryId))!;
  }

  /** Demo seed / tests: insert without an audit row. */
  insert(input: NewEntryInput, attachments: NewAttachment[] = []): RecordEntry {
    const metas: RecordAttachmentMeta[] = attachments.map((a) => {
      const id = newEntityId("att");
      const meta = { id, fileName: a.fileName, mimeType: a.mimeType, byteSize: a.data.length };
      this.files.set(id, { ...meta, entryId: input.id, data: Buffer.from(a.data) });
      return meta;
    });
    const e: MemEntry = {
      ...input,
      createdAt: input.createdAt ?? new Date().toISOString(),
      attachments: metas,
      fulfilledAt: null,
      fulfilledByFacilityId: null,
      fulfilledByName: null,
      labResults: null,
    };
    this.entries.push(Object.freeze(clone(e)) as MemEntry);
    return { ...clone(e), amendedByEntryIds: [] } as RecordEntry;
  }

  async getAttachment(id: string): Promise<StoredAttachment | null> {
    const f = this.files.get(id);
    return f ? { ...f, data: Buffer.from(f.data) } : null;
  }

  count(): number {
    return this.entries.length;
  }

  async purgeUsers(spec: PurgeSpec): Promise<RecordPurgeCounts> {
    const patients = new Set(spec.patientIds);
    const authors = new Set(spec.authorIds);
    const gone = new Set(this.entries.filter((e) => patients.has(e.patientId) || authors.has(e.authorId)).map((e) => e.id));
    const facilityIds = new Set(spec.facilities.map((f) => f.id));
    const before = { entries: this.entries.length, files: this.files.size, alerts: this.alerts.length };
    this.entries = this.entries
      .filter((e) => !gone.has(e.id))
      .map((e) => (e.amendsEntryId && gone.has(e.amendsEntryId) ? (Object.freeze({ ...clone(e), amendsEntryId: null }) as MemEntry) : e));
    for (const [id, f] of [...this.files]) if (gone.has(f.entryId)) this.files.delete(id);
    this.alerts = this.alerts.filter(
      (a) => !(facilityIds.has(a.facilityId) || patients.has(a.patientId) || gone.has(a.entryId) || gone.has(a.correctionEntryId))
    );
    let anonymized = 0;
    this.entries = this.entries.map((e) => {
      if (!e.fulfilledByFacilityId || !facilityIds.has(e.fulfilledByFacilityId)) return e;
      const kind = spec.facilities.find((f) => f.id === e.fulfilledByFacilityId)!.kind;
      anonymized++;
      return Object.freeze({ ...clone(e), fulfilledByFacilityId: null, fulfilledByName: ANON_FACILITY_NAME[kind] }) as MemEntry;
    });
    return {
      entries: before.entries - this.entries.length,
      attachments: before.files - this.files.size,
      alerts: before.alerts - this.alerts.length,
      anonymizedFulfilments: anonymized,
    };
  }
}

/** Deep copy so callers never mutate stored entries. */
function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/* ------------------------------------------------------------------ */
/* Postgres                                                            */
/* ------------------------------------------------------------------ */

type Row = Record<string, unknown>;

/** Minimal Prisma surface (keeps tests free of a generated client). */
export type RecordPrisma = {
  medicalRecordEntry: {
    findMany(args: Row): Promise<Row[]>;
    findUnique(args: Row): Promise<Row | null>;
  };
  recordAttachment: { findUnique(args: Row): Promise<Row | null> };
  facilityAlert: {
    findMany(args: Row): Promise<Row[]>;
    findFirst(args: Row): Promise<Row | null>;
  };
  $transaction<T>(fn: (tx: {
    medicalRecordEntry: {
      create(args: Row): Promise<Row>;
      updateMany(args: Row): Promise<{ count: number }>;
      findUnique(args: Row): Promise<Row | null>;
    };
    accessLog: { create(args: Row): Promise<unknown> };
    facilityAlert: {
      create(args: Row): Promise<Row>;
      updateMany(args: Row): Promise<{ count: number }>;
    };
  }) => Promise<T>): Promise<T>;
};

/** Maps a database row to a facility alert. */
function rowToAlert(r: Row): FacilityAlert {
  return {
    id: String(r.id),
    facilityId: String(r.facilityId),
    kind: "prescription_voided",
    patientId: String(r.patientId),
    patientName: String(r.patientName),
    patientCedulaMasked: String(r.patientCedulaMasked),
    entryId: String(r.entryId),
    correctionEntryId: String(r.correctionEntryId),
    originalTitle: String(r.originalTitle),
    correctionTitle: String(r.correctionTitle),
    doctorName: String(r.doctorName),
    dispensedAt: isoOf(r.dispensedAt),
    createdAt: isoOf(r.createdAt)!,
    readAt: isoOf(r.readAt),
  };
}

const ATTACHMENT_META = { select: { id: true, fileName: true, mimeType: true, byteSize: true }, orderBy: { createdAt: "asc" } };

/** Date value → ISO string or null. */
function isoOf(v: unknown): string | null {
  if (v == null) return null;
  return v instanceof Date ? v.toISOString() : String(v);
}

/** Maps a database row (encrypted fields already decrypted) to a record entry. */
function rowToEntry(r: Row): RecordEntry {
  return {
    id: String(r.id),
    patientId: String(r.patientId),
    type: r.type as RecordEntryType,
    title: String(r.title),
    body: String(r.body ?? ""),
    occurredAt: isoOf(r.occurredAt)!,
    authorType: r.authorType as AccountRole,
    authorId: String(r.authorId),
    signedByName: String(r.signedByName),
    signedByCredential: (r.signedByCredential as string | null) ?? null,
    institution: (r.institution as string | null) ?? null,
    data: ((r.data as RecordEntryData | null) ?? { kind: "basic" }) as RecordEntryData,
    attachments: ((r.attachments as Row[] | undefined) ?? []).map((a) => ({
      id: String(a.id),
      fileName: String(a.fileName),
      mimeType: String(a.mimeType),
      byteSize: Number(a.byteSize),
    })),
    amendsEntryId: (r.amendsEntryId as string | null) ?? null,
    amendedByEntryIds: [],
    fulfilledAt: isoOf(r.fulfilledAt),
    fulfilledByFacilityId: (r.fulfilledByFacilityId as string | null) ?? null,
    fulfilledByName: (r.fulfilledByName as string | null) ?? null,
    labResults:
      r.resultsUrl || r.resultsAccessCode || r.resultsNote
        ? {
            url: (r.resultsUrl as string | null) ?? null,
            accessCode: (r.resultsAccessCode as string | null) ?? null,
            note: (r.resultsNote as string | null) ?? null,
          }
        : null,
    createdAt: isoOf(r.createdAt)!,
  };
}

/** Postgres EMR repository (clinical text fields encrypted at rest). */
export class PrismaRecordRepository implements RecordRepository {
  readonly storage = "database" as const;
  constructor(private readonly db: RecordPrisma) {}

  async purgeUsers(spec: PurgeSpec, tx?: unknown): Promise<RecordPurgeCounts> {
    return prismaPurgeUsers((tx ?? this.db) as PurgeDb, spec);
  }

  async listForPatient(patientId: string, types: readonly RecordEntryType[] | "all"): Promise<RecordEntry[]> {
    const rows = await this.db.medicalRecordEntry.findMany({
      where: types === "all" ? { patientId } : { patientId, type: { in: [...types] } },
      include: { attachments: ATTACHMENT_META },
      orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
      take: 1000,
    });
    return withAmendments(rows.map(rowToEntry));
  }

  async get(id: string): Promise<RecordEntry | null> {
    const row = await this.db.medicalRecordEntry.findUnique({
      where: { id },
      include: { attachments: ATTACHMENT_META, amendments: { select: { id: true }, orderBy: { createdAt: "asc" } } },
    });
    if (!row) return null;
    const e = rowToEntry(row);
    e.amendedByEntryIds = ((row.amendments as Row[] | undefined) ?? []).map((a) => String(a.id));
    return e;
  }

  async fulfill(entryId: string, by: FulfillInput, audit: AccessLogInput): Promise<RecordEntry> {
    const log = toAccessLogEntry(audit);
    let won = false;
    try {
      won = await this.db.$transaction(async (tx) => {
        // Conditional UPDATE = the atomic claim: Postgres row-locks it, so of two
        // concurrent dispenses exactly one matches "fulfilledAt IS NULL".
        const { count } = await tx.medicalRecordEntry.updateMany({
          where: { id: entryId, type: { in: ["prescription", "lab_order"] }, fulfilledAt: null, amendments: { none: {} } },
          data: {
            fulfilledAt: new Date(by.at),
            fulfilledByFacilityId: by.facilityId,
            fulfilledByName: by.name,
            // Only lab orders carry results; the trigger refuses them on prescriptions.
            ...(by.labResults
              ? { resultsUrl: by.labResults.url, resultsAccessCode: by.labResults.accessCode, resultsNote: by.labResults.note }
              : {}),
          },
        });
        if (count !== 1) return false;
        if (by.quantities?.length) {
          await (tx as unknown as { dispenseQuantity: { createMany(a: unknown): Promise<unknown> } }).dispenseQuantity.createMany({
            data: by.quantities.map((q) => ({ entryId, medIndex: q.index, quantity: q.quantity, facilityId: by.facilityId })),
          });
        }
        await tx.accessLog.create({ data: { ...log, createdAt: new Date(log.createdAt) } });
        return true;
      });
    } catch (err) {
      // The trigger refuses e.g. a correction that committed in between; report
      // the real state if there is a refusal to report, else it's a write failure.
      const now = await this.get(entryId).catch(() => null);
      const refusal = refusalFor(now);
      if (refusal) throw new FulfillError(refusal, now);
      throw err;
    }
    const after = await this.get(entryId);
    if (!won) throw new FulfillError(refusalFor(after) ?? "ALREADY_DISPENSED", after);
    return after!;
  }

  async create(input: NewEntryInput, attachments: NewAttachment[], audit: AccessLogInput, voidCtx?: VoidContext): Promise<CreateResult> {
    const log = toAccessLogEntry(audit);
    return this.db.$transaction(async (tx) => {
      await tx.accessLog.create({ data: { ...log, createdAt: new Date(log.createdAt) } });
      // The amend trigger locks the original row (FOR UPDATE) for the rest of this
      // transaction: a concurrent dispense either committed before (seen below) or
      // waits and is then refused (the receta was corrected).
      const row = await tx.medicalRecordEntry.create({
        data: {
          id: input.id,
          patientId: input.patientId,
          type: input.type,
          title: input.title,
          body: input.body,
          occurredAt: new Date(input.occurredAt),
          authorType: input.authorType,
          authorId: input.authorId,
          signedByName: input.signedByName,
          signedByCredential: input.signedByCredential,
          institution: input.institution,
          data: input.data,
          amendsEntryId: input.amendsEntryId,
          ...(input.createdAt ? { createdAt: new Date(input.createdAt) } : {}),
          attachments: {
            create: attachments.map((a) => ({
              id: newEntityId("att"),
              fileName: a.fileName,
              mimeType: a.mimeType,
              byteSize: a.data.length,
              data: a.data,
            })),
          },
        },
        include: { attachments: ATTACHMENT_META },
      });
      const entry = rowToEntry(row);
      let voidAlert: FacilityAlert | null = null;
      if (input.amendsEntryId) {
        const origRow = await tx.medicalRecordEntry.findUnique({ where: { id: input.amendsEntryId } });
        const orig = origRow ? rowToEntry(origRow) : null;
        if (orig && voidsDispensed(orig)) {
          if (!voidCtx) throw new VoidContextRequiredError();
          const vlog = toAccessLogEntry(voidCtx.voidAudit);
          await tx.accessLog.create({ data: { ...vlog, createdAt: new Date(vlog.createdAt) } });
          const alert = buildAlert(newEntityId("alr"), orig, entry, voidCtx, new Date().toISOString());
          const created = await tx.facilityAlert.create({
            data: {
              ...alert,
              dispensedAt: alert.dispensedAt ? new Date(alert.dispensedAt) : null,
              createdAt: new Date(alert.createdAt),
              readAt: null,
            },
          });
          voidAlert = rowToAlert(created);
        }
      }
      return { entry, voidAlert };
    });
  }

  async listAlerts(facilityId: string, limit: number): Promise<FacilityAlert[]> {
    const rows = await this.db.facilityAlert.findMany({ where: { facilityId }, orderBy: { createdAt: "desc" }, take: limit });
    return rows.map(rowToAlert);
  }

  async markAlertRead(alertId: string, facilityId: string, audit: AccessLogInput): Promise<FacilityAlert | null> {
    const existing = await this.db.facilityAlert.findFirst({ where: { id: alertId, facilityId } });
    if (!existing) return null;
    if (existing.readAt) return rowToAlert(existing);
    const log = toAccessLogEntry(audit);
    await this.db.$transaction(async (tx) => {
      const { count } = await tx.facilityAlert.updateMany({ where: { id: alertId, facilityId, readAt: null }, data: { readAt: new Date() } });
      if (count === 1) await tx.accessLog.create({ data: { ...log, createdAt: new Date(log.createdAt) } });
    });
    const after = await this.db.facilityAlert.findFirst({ where: { id: alertId, facilityId } });
    return after ? rowToAlert(after) : null;
  }

  async getAttachment(id: string): Promise<StoredAttachment | null> {
    const r = await this.db.recordAttachment.findUnique({ where: { id } });
    if (!r || !r.data) return null;
    return {
      id: String(r.id),
      entryId: String(r.entryId),
      fileName: String(r.fileName),
      mimeType: String(r.mimeType),
      byteSize: Number(r.byteSize),
      data: Buffer.from(r.data as Uint8Array),
    };
  }
}

/* ------------------------------------------------------------------ */
/* Demo entries (fake mode)                                            */
/* ------------------------------------------------------------------ */

/** A tiny valid PDF ("Hemograma") so the demo lab result has an attachment. */
export function demoPdfBytes(text = "Resultado de laboratorio (demo)"): Buffer {
  const content = `BT /F1 14 Tf 72 720 Td (${text.replace(/[()\\]/g, "")}) Tj ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/** Adds demo record entries for the demo patient. */
export function seedDemoRecords(repo: MemoryRecordRepository): void {
  const doc = {
    authorType: "doctor" as const,
    authorId: "doc-1",
    signedByName: "Dra. María Fernández",
    signedByCredential: "Exequátur 12345",
    institution: "Clínica del Corazón",
  };
  repo.insert({
    ...doc,
    id: "rec-demo-note",
    patientId: "pat-1",
    type: "note",
    title: "Consulta de control",
    body: "Paciente asintomático. Glucosa en ayunas 108 mg/dL. Se indica dieta y ejercicio; control en 3 meses.",
    occurredAt: "2026-09-02T14:30:00.000Z",
    data: { kind: "basic" },
    amendsEntryId: null,
    createdAt: "2026-09-02T14:40:00.000Z",
  });
  repo.insert({
    ...doc,
    id: "rec-demo-rx",
    patientId: "pat-1",
    type: "prescription",
    title: "Metformina 500 mg",
    body: "Control de glucosa en 3 meses.",
    occurredAt: "2026-09-02T14:45:00.000Z",
    data: {
      kind: "prescription",
      patient: { name: "Juan Pérez", cedula: "001-1234567-8", birthDate: "1990-05-10", age: 36 },
      prescriber: {
        name: "Dra. María Fernández",
        specialty: "Cardiología",
        exequatur: "12345",
        institutionName: "Clínica del Corazón",
        institutionAddress: "Av. Winston Churchill 1099, Santo Domingo",
        phone: "+1-809-555-0101",
      },
      medications: [
        {
          name: "Metformina",
          concentration: "500 mg",
          form: "Tableta",
          dose: "1 tableta",
          frequency: "cada 12 horas",
          duration: "90 días",
          quantity: "180 tabletas",
          instructions: "Tomar con las comidas",
        },
      ],
      diagnosis: "Prediabetes (R73.03)",
    },
    amendsEntryId: null,
    createdAt: "2026-09-02T14:46:00.000Z",
  });
  repo.insert(
    {
      id: "rec-demo-lab",
      patientId: "pat-1",
      type: "lab_result",
      title: "Hemoglobina glicosilada (HbA1c)",
      body: "HbA1c: 6.1 % (referencia < 5.7 %).",
      occurredAt: "2026-08-28T13:00:00.000Z",
      authorType: "laboratory",
      authorId: "fac-2",
      signedByName: "Lic. Rosa Almonte, bioanalista",
      signedByCredential: "Habilitación MISPAS LAB-0001",
      institution: "Laboratorio Clínico Duarte",
      data: { kind: "basic" },
      amendsEntryId: null,
      createdAt: "2026-08-28T15:00:00.000Z",
    },
    [{ fileName: "hba1c.pdf", mimeType: "application/pdf", data: demoPdfBytes("HbA1c 6.1 %") }]
  );
  repo.insert({
    ...doc,
    id: "rec-demo-vac",
    patientId: "pat-1",
    type: "vaccination",
    title: "Influenza (temporada 2026)",
    body: "",
    occurredAt: "2026-04-10T13:15:00.000Z",
    data: { kind: "vaccination", doseLabel: "Dosis anual", lot: "FLU-26-0042" },
    amendsEntryId: null,
    createdAt: "2026-04-10T13:20:00.000Z",
  });
}

type PurgeDb = {
  medicalRecordEntry: {
    findMany(a: Row): Promise<Row[]>;
    updateMany(a: Row): Promise<{ count: number }>;
    deleteMany(a: Row): Promise<{ count: number }>;
  };
  recordAttachment: { deleteMany(a: Row): Promise<{ count: number }> };
  facilityAlert: { deleteMany(a: Row): Promise<{ count: number }> };
  dispenseQuantity?: { deleteMany(a: Row): Promise<{ count: number }> };
};

/** Deletes a purged user's records in Postgres (admin full deletion). */
async function prismaPurgeUsers(db: PurgeDb, spec: PurgeSpec): Promise<RecordPurgeCounts> {
  const facilityIds = spec.facilities.map((f) => f.id);
  const rows = await db.medicalRecordEntry.findMany({
    where: { OR: [{ patientId: { in: spec.patientIds } }, { authorId: { in: spec.authorIds } }] },
    select: { id: true },
  });
  const ids = rows.map((r) => String(r.id));
  const alerts = await db.facilityAlert.deleteMany({
    where: { OR: [{ facilityId: { in: facilityIds } }, { patientId: { in: spec.patientIds } }, { entryId: { in: ids } }, { correctionEntryId: { in: ids } }] },
  });
  const attachments = await db.recordAttachment.deleteMany({ where: { entryId: { in: ids } } });
  await db.dispenseQuantity?.deleteMany({ where: { entryId: { in: ids } } });
  // Amend links first (FK is RESTRICT): afterwards the entries can go in any order.
  await db.medicalRecordEntry.updateMany({ where: { OR: [{ id: { in: ids } }, { amendsEntryId: { in: ids } }] }, data: { amendsEntryId: null } });
  const entries = await db.medicalRecordEntry.deleteMany({ where: { id: { in: ids } } });
  let anonymized = 0;
  for (const f of spec.facilities) {
    const r = await db.medicalRecordEntry.updateMany({
      where: { fulfilledByFacilityId: f.id },
      data: { fulfilledByFacilityId: null, fulfilledByName: ANON_FACILITY_NAME[f.kind] },
    });
    anonymized += r.count;
  }
  return { entries: entries.count, attachments: attachments.count, alerts: alerts.count, anonymizedFulfilments: anonymized };
}

const recordScope = new AsyncLocalStorage<RecordRepository>();
/** Restrict a clinical write handler to its caller's existing transaction. */
export function withRecordRepository<T>(repository: RecordRepository, fn: () => Promise<T>): Promise<T> {
  return recordScope.run(repository, fn);
}
let repo: RecordRepository | null = null;

/** Current EMR repository. */
export function getRecordStore(): RecordRepository {
  const scoped = recordScope.getStore();
  if (scoped) return scoped;
  if (!repo) {
    if (useFakeData) {
      const mem = new MemoryRecordRepository();
      if (seedDemoInMemory) seedDemoRecords(mem);
      repo = mem;
    } else {
       
      const { prisma } = require("../db/prisma") as typeof import("../db/prisma");
      repo = new PrismaRecordRepository(prisma as unknown as RecordPrisma);
    }
  }
  return repo;
}

/** Tests: swap the repository; a fresh (demo-seeded) memory one when called with no argument. */
export function resetRecordStoreForTests(next?: RecordRepository): RecordRepository {
  if (next) repo = next;
  else {
    const mem = new MemoryRecordRepository();
    seedDemoRecords(mem);
    repo = mem;
  }
  return repo;
}
