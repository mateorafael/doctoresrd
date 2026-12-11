/**
 * Patient header tags — append-only change history (who added / removed which
 * allergy, continuous medication or condition, and when).
 *
 * Fail closed: the access-log row (patient.tag_add / patient.tag_remove) and the
 * history row are written together — in one Postgres transaction in database
 * mode — and the caller only changes the patient's tags after both are stored.
 * Rows are never updated or deleted (trigger patient_tag_changes_guard).
 */
import type { PatientTagCategory, PatientTagChange } from "@doctoresrd/shared";
import { useFakeData } from "../config/dataMode";
import { getAccessLog, toAccessLogEntry, type AccessLogInput } from "./accessLog";
import { newEntityId } from "./ids";

type NewTagChange = {
  patientId: string;
  category: PatientTagCategory;
  tag: string;
  action: "add" | "remove";
  doctorId: string;
  doctorName: string;
  now?: Date;
};

interface PatientTagHistoryRepository {
  readonly storage: "memory" | "database";
  /** Writes the audit row + the history row (both or neither); throws on failure. */
  record(change: NewTagChange, audit: AccessLogInput): Promise<PatientTagChange>;
  /** Newest first. */
  forPatient(patientId: string, limit: number): Promise<PatientTagChange[]>;
  /** Admin purge: rows of the deleted patients and rows written by the deleted doctors. */
  purge(patientIds: string[], doctorIds: string[], tx?: unknown): Promise<number>;
}

/** Completes a new tag change with id and timestamp. */
function toTagChange(c: NewTagChange): PatientTagChange {
  return {
    id: newEntityId("ptc"),
    patientId: c.patientId,
    category: c.category,
    tag: c.tag,
    action: c.action,
    doctorId: c.doctorId,
    doctorName: c.doctorName,
    createdAt: (c.now ?? new Date()).toISOString(),
  };
}

/** In-memory tag history (tests and demo mode). */
export class MemoryPatientTagHistoryRepository implements PatientTagHistoryRepository {
  readonly storage = "memory" as const;
  private rows: PatientTagChange[] = [];
  /** Tests: make the next record() fail (simulates a database outage). */
  failNext = false;

  async record(change: NewTagChange, audit: AccessLogInput): Promise<PatientTagChange> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error("tag history unavailable (test)");
    }
    const row = toTagChange(change);
    await getAccessLog().append({ ...audit, now: new Date(row.createdAt) });
    this.rows.push(Object.freeze(row) as PatientTagChange);
    return { ...row };
  }

  async purge(patientIds: string[], doctorIds: string[]): Promise<number> {
    const before = this.rows.length;
    this.rows = this.rows.filter((r) => !patientIds.includes(r.patientId) && !doctorIds.includes(r.doctorId));
    return before - this.rows.length;
  }

  async forPatient(patientId: string, limit: number): Promise<PatientTagChange[]> {
    return this.rows
      .filter((r) => r.patientId === patientId)
      .reverse()
      .slice(0, limit)
      .map((r) => ({ ...r }));
  }
}

type Row = Record<string, unknown>;
type TagHistoryPrisma = {
  $transaction<T>(
    fn: (tx: { accessLog: { create(a: { data: Row }): Promise<unknown> }; patientTagChange: { create(a: { data: Row }): Promise<unknown> } }) => Promise<T>
  ): Promise<T>;
  patientTagChange: { findMany(a: Row): Promise<Row[]>; deleteMany(a: Row): Promise<{ count: number }> };
};

/** Maps a database row to a tag change. */
function rowToChange(r: Row): PatientTagChange {
  return {
    id: String(r.id),
    patientId: String(r.patientId),
    category: r.category as PatientTagCategory,
    tag: String(r.tag),
    action: r.action === "remove" ? "remove" : "add",
    doctorId: String(r.doctorId),
    doctorName: String(r.doctorName),
    createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
  };
}

/** Postgres tag history: every allergy/medication/condition tag change a doctor makes is logged. */
export class PrismaPatientTagHistoryRepository implements PatientTagHistoryRepository {
  readonly storage = "database" as const;
  constructor(private readonly db: TagHistoryPrisma) {}

  async record(change: NewTagChange, audit: AccessLogInput): Promise<PatientTagChange> {
    const row = toTagChange(change);
    const log = toAccessLogEntry({ ...audit, now: new Date(row.createdAt) });
    await this.db.$transaction(async (tx) => {
      await tx.accessLog.create({ data: { ...log, createdAt: new Date(log.createdAt) } });
      await tx.patientTagChange.create({ data: { ...row, createdAt: new Date(row.createdAt) } });
    });
    return row;
  }

  async purge(patientIds: string[], doctorIds: string[], tx?: unknown): Promise<number> {
    const t = ((tx as TagHistoryPrisma | undefined) ?? this.db).patientTagChange;
    const r = await t.deleteMany({ where: { OR: [{ patientId: { in: patientIds } }, { doctorId: { in: doctorIds } }] } });
    return r.count;
  }

  async forPatient(patientId: string, limit: number): Promise<PatientTagChange[]> {
    const rows = await this.db.patientTagChange.findMany({
      where: { patientId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit,
    });
    return rows.map(rowToChange);
  }
}

let repo: PatientTagHistoryRepository | null = null;

/** Current tag history repository. */
export function getPatientTagHistory(): PatientTagHistoryRepository {
  if (!repo) {
    if (useFakeData) repo = new MemoryPatientTagHistoryRepository();
    else {
       
      const { prisma } = require("../db/prisma") as typeof import("../db/prisma");
      repo = new PrismaPatientTagHistoryRepository(prisma as unknown as TagHistoryPrisma);
    }
  }
  return repo;
}

/** Tests: swap the repository; a fresh memory one when called with no argument. */
export function resetPatientTagHistoryForTests(next?: PatientTagHistoryRepository): PatientTagHistoryRepository {
  repo = next ?? new MemoryPatientTagHistoryRepository();
  return repo;
}
