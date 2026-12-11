/**
 * Auxiliares B4 — signable document types (registerSignable). Each type says which owner
 * may use it, how a draft is validated, and how a signed document becomes a record entry
 * (materialize: runs the SAME handler and checks as the professional's direct action).
 */
import { getRecordStore } from "../../data/recordStore";
import { parseLabTests, parseMedications } from "../../routes/records";

/** A validation failure (HTTP status, code and Spanish message). */
export type Fail = { status: number; code: string; error: string };
type SignableType = {
  key: string;
  name: string;
  ownerTypes: readonly string[];
  schemaVersion: number;
  /** Normalized content or a Fail. */
  validate(raw: Record<string, unknown>, ctx: { patientId: string; ownerType: string; ownerId: string }): Promise<Record<string, unknown> | Fail>;
  /** How the signed content is materialized (see service.materialize). */
  target: { kind: "record"; entryType: "prescription" | "lab_order" } | { kind: "fulfill"; entryType: "prescription" | "lab_order" };
  /** May a signature be voided after materialization? (fulfilments are final) */
  voidable: boolean;
};

const types = new Map<string, SignableType>();
/** Registers a signable document type (receta, lab order, dispensing, lab fulfilment). */
function registerSignable(t: SignableType): void {
  if (!/^[a-z_]{3,40}$/.test(t.key) || types.has(t.key)) throw new Error(`tipo firmable inválido: ${t.key}`);
  types.set(t.key, Object.freeze({ ...t }));
}
/** Looks up a signable type by key. */
export const getSignable = (k: unknown): SignableType | undefined => (typeof k === "string" ? types.get(k) : undefined);
/** Signable types an owner type (doctor, pharmacy, laboratory) can prepare. */
export const listSignables = (ownerType: string) => [...types.values()].filter((t) => t.ownerTypes.includes(ownerType));

/** 400 validation failure. */
const bad = (code: string, error: string): Fail => ({ status: 400, code, error });
/** Type guard for a validation failure. */
const isFail = (v: unknown): v is Fail => !!v && typeof v === "object" && "status" in v && "code" in v;
/** Copies only the listed keys; strings ≤ max; nothing else (no attachments, no amends). */
function pick(raw: Record<string, unknown>, keys: string[]): Record<string, unknown> | Fail {
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const v = raw[k];
    if (v === undefined || v === null || v === "") continue;
    if (typeof v === "string" && v.length > 4000) return bad("VALIDATION_ERROR", "Un campo es demasiado largo.");
    out[k] = v;
  }
  return out;
}
const DOCTOR_COMMON = ["title", "body", "locationId", "institutionName", "institutionAddress", "institutionPhone", "codes"];

registerSignable({
  key: "receta",
  name: "Receta",
  ownerTypes: ["doctor"],
  schemaVersion: 1,
  target: { kind: "record", entryType: "prescription" },
  voidable: true,
  async validate(raw) {
    const c = pick(raw, [...DOCTOR_COMMON, "medications", "diagnosis"]);
    if (isFail(c)) return c;
    const meds = parseMedications(c.medications);
    return Array.isArray(meds) ? c : meds;
  },
});
registerSignable({
  key: "orden_laboratorio",
  name: "Orden de laboratorio",
  ownerTypes: ["doctor"],
  schemaVersion: 1,
  target: { kind: "record", entryType: "lab_order" },
  voidable: true,
  async validate(raw) {
    const c = pick(raw, [...DOCTOR_COMMON, "tests", "reason", "urgency", "fasting"]);
    if (isFail(c)) return c;
    const tests = parseLabTests(c.tests);
    if (!Array.isArray(tests)) return tests;
    if (typeof c.reason !== "string" || !c.reason.trim()) return bad("REASON_REQUIRED", "Escribe el motivo o diagnóstico de la orden.");
    return c;
  },
});

/** Finds the open (not yet dispensed/processed) prescription or lab order a fulfilment refers to. */
async function openEntry(raw: Record<string, unknown>, patientId: string, type: "prescription" | "lab_order"): Promise<Fail | null> {
  const id = typeof raw.entryId === "string" ? raw.entryId.slice(0, 100) : "";
  const e = id ? await getRecordStore().get(id) : null;
  if (!e || e.patientId !== patientId || e.type !== type) return { status: 404, code: "ENTRY_NOT_FOUND", error: type === "prescription" ? "No encontramos esa receta." : "No encontramos esa orden." };
  if (e.fulfilledAt) return { status: 409, code: "ALREADY_DISPENSED", error: type === "prescription" ? "Esa receta ya fue despachada." : "Esa orden ya fue procesada." };
  return null;
}
registerSignable({
  key: "dispensacion",
  name: "Dispensación de receta",
  ownerTypes: ["pharmacy"],
  schemaVersion: 1,
  target: { kind: "fulfill", entryType: "prescription" },
  voidable: false,
  async validate(raw, ctx) {
    const f = await openEntry(raw, ctx.patientId, "prescription");
    return f ?? { entryId: String(raw.entryId) };
  },
});
registerSignable({
  key: "cumplimiento_laboratorio",
  name: "Orden de laboratorio procesada",
  ownerTypes: ["laboratory"],
  schemaVersion: 1,
  target: { kind: "fulfill", entryType: "lab_order" },
  voidable: false,
  async validate(raw, ctx) {
    const f = await openEntry(raw, ctx.patientId, "lab_order");
    if (f) return f;
    const c = pick(raw, ["entryId", "resultsUrl", "accessCode", "note"]);
    if (isFail(c)) return c;
    for (const k of ["resultsUrl", "accessCode", "note"]) if (c[k] !== undefined && typeof c[k] !== "string") return bad("INVALID_RESULTS", "Los datos del resultado no son válidos.");
    return c;
  },
});
