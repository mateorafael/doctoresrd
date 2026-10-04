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
 * failure aborts the add. Nothing here ever updates or deletes an entry.
 */
import {
  compareEntriesNewestFirst,
  type AccountRole,
  type RecordAttachmentMeta,
  type RecordEntry,
  type RecordEntryData,
  type RecordEntryType,
} from "@doctoresrd/shared";
import { seedDemoInMemory, useFakeData } from "../config/dataMode";
import { getAccessLog, toAccessLogEntry, type AccessLogInput } from "./accessLog";
import { newEntityId } from "./ids";

export type NewAttachment = { fileName: string; mimeType: string; data: Buffer };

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

export type StoredAttachment = RecordAttachmentMeta & { entryId: string; data: Buffer };

export interface RecordRepository {
  readonly storage: "memory" | "database";
  /** Entries of these types (or all), newest first, with amendedByEntryIds filled in. */
  listForPatient(patientId: string, types: readonly RecordEntryType[] | "all"): Promise<RecordEntry[]>;
  get(id: string): Promise<RecordEntry | null>;
  /** Creates the entry + attachments and writes `audit` atomically. */
  create(input: NewEntryInput, attachments: NewAttachment[], audit: AccessLogInput): Promise<RecordEntry>;
  getAttachment(id: string): Promise<StoredAttachment | null>;
}

export function newRecordEntryId(): string {
  return newEntityId("rec");
}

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

export class MemoryRecordRepository implements RecordRepository {
  readonly storage = "memory" as const;
  private entries: MemEntry[] = [];
  private files = new Map<string, StoredAttachment>();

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

  async create(input: NewEntryInput, attachments: NewAttachment[], audit: AccessLogInput): Promise<RecordEntry> {
    // Audit first: if it can't be written the entry is not created.
    await getAccessLog().append(audit);
    return this.insert(input, attachments);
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
      fulfilledByName: null,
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
}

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
  $transaction<T>(fn: (tx: {
    medicalRecordEntry: { create(args: Row): Promise<Row> };
    accessLog: { create(args: Row): Promise<unknown> };
  }) => Promise<T>): Promise<T>;
};

const ATTACHMENT_META = { select: { id: true, fileName: true, mimeType: true, byteSize: true }, orderBy: { createdAt: "asc" } };

function isoOf(v: unknown): string | null {
  if (v == null) return null;
  return v instanceof Date ? v.toISOString() : String(v);
}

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
    fulfilledByName: (r.fulfilledByName as string | null) ?? null,
    createdAt: isoOf(r.createdAt)!,
  };
}

export class PrismaRecordRepository implements RecordRepository {
  readonly storage = "database" as const;
  constructor(private readonly db: RecordPrisma) {}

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

  async create(input: NewEntryInput, attachments: NewAttachment[], audit: AccessLogInput): Promise<RecordEntry> {
    const log = toAccessLogEntry(audit);
    const row = await this.db.$transaction(async (tx) => {
      await tx.accessLog.create({ data: { ...log, createdAt: new Date(log.createdAt) } });
      return tx.medicalRecordEntry.create({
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
    });
    return rowToEntry(row);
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
      signedByCredential: "Licencia LAB-0001",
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

let repo: RecordRepository | null = null;

export function getRecordStore(): RecordRepository {
  if (!repo) {
    if (useFakeData) {
      const mem = new MemoryRecordRepository();
      if (seedDemoInMemory) seedDemoRecords(mem);
      repo = mem;
    } else {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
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
