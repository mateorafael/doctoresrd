/**
 * Patient health insurance (seguro médico / ARS): up to two policies, the first is the primary.
 * Pure helpers shared by the API and the web app (apps/web/src/utils/insurance.ts is a byte-identical copy).
 */

export const INSURER_OTHER = "other" as const;

/** Common Dominican ARS / insurers. "Otra" (free text) covers everything else. */
export const INSURERS: ReadonlyArray<{ id: string; name: string }> = [
  { id: "senasa", name: "SeNaSa" },
  { id: "humano", name: "ARS Humano" },
  { id: "universal", name: "ARS Universal" },
  { id: "mapfre", name: "Mapfre Salud ARS" },
  { id: "palic", name: "Palic Salud" },
  { id: "futuro", name: "ARS Futuro" },
  { id: "monumental", name: "ARS Monumental" },
  { id: "reservas", name: "ARS Reservas" },
  { id: "cmd", name: "ARS CMD" },
  { id: "simag", name: "ARS Simag" },
  { id: "yunen", name: "ARS Yunén" },
  { id: "bhd", name: "Plan Salud BHD" },
  { id: "renacer", name: "ARS Renacer" },
  { id: "asemap", name: "ARS Asemap" },
  { id: "metasalud", name: "ARS Meta Salud" },
  { id: "semma", name: "ARS Semma" },
  { id: "constitucion", name: "ARS Constitución" },
  { id: "aps", name: "ARS APS" },
  { id: "gma", name: "ARS GMA" },
  { id: "inabima", name: "Inabima" },
  { id: "sesup", name: "Seguro de Salud Particular (privado)" },
] as const;

/** Max ARS policies per patient. */
export const INSURANCE_MAX_POLICIES = 2;
/** Field limits. */
export const INSURANCE_LIMITS = { insurerName: 60, plan: 60, policyMin: 3, policyMax: 30, notes: 200 } as const;

/** One policy as stored / shown. `priority` is derived from the position (1 = principal, 2 = secundario). */
export type InsurancePolicy = {
  /** An INSURERS id, or "other". */
  insurerId: string;
  /** Display name (for "other": what the user typed). */
  insurerName: string;
  plan: string | null;
  /** Afiliado / póliza number. */
  policyNumber: string;
  /** YYYY-MM-DD, optional. */
  expiresOn: string | null;
  notes: string | null;
};

/** Validation result. */
export type InsuranceResult =
  | { ok: true; value: InsurancePolicy[] }
  | { ok: false; code: "INVALID_INSURANCE" | "TOO_MANY_INSURANCES" | "DUPLICATE_INSURANCE"; message: string; index?: number };

/** Single-line text up to max, null when empty. */
const oneLine = (v: unknown, max: number): string | null | "invalid" => {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") return "invalid";
  const s = v.replace(/\s+/g, " ").trim();
  if (!s) return null;
  // eslint-disable-next-line no-control-regex
  if (s.length > max || /[\u0000-\u001f<>]/.test(s)) return "invalid";
  return s;
};

const POLICY_RE = /^[A-Za-z0-9][A-Za-z0-9 ./-]*$/;

/** Valid YYYY-MM-DD. */
function validDay(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s && d.getUTCFullYear() >= 1990 && d.getUTCFullYear() <= 2100;
}

/** ARS by id. */
export function getInsurer(id: string): { id: string; name: string } | undefined {
  return INSURERS.find((i) => i.id === id);
}

/** Validates + normalizes the full list a client sends (an empty list clears the insurance). */
export function normalizeInsurances(raw: unknown): InsuranceResult {
  if (raw === undefined || raw === null) return { ok: true, value: [] };
  if (!Array.isArray(raw)) return { ok: false, code: "INVALID_INSURANCE", message: "El seguro médico no es válido." };
  if (raw.length > INSURANCE_MAX_POLICIES) {
    return { ok: false, code: "TOO_MANY_INSURANCES", message: `Máximo ${INSURANCE_MAX_POLICIES} seguros (principal y secundario).` };
  }
  const out: InsurancePolicy[] = [];
  for (let i = 0; i < raw.length; i++) {
    const r = (raw[i] ?? {}) as Record<string, unknown>;
    const fail = (message: string) => ({ ok: false as const, code: "INVALID_INSURANCE" as const, message, index: i });
    if (typeof raw[i] !== "object" || raw[i] === null || Array.isArray(raw[i])) return fail("El seguro médico no es válido.");
    const insurerId = typeof r.insurerId === "string" ? r.insurerId.trim() : "";
    let insurerName: string;
    if (insurerId === INSURER_OTHER) {
      const n = oneLine(r.insurerName, INSURANCE_LIMITS.insurerName);
      if (n === "invalid" || !n || n.length < 2) return fail("Escribe el nombre de la aseguradora.");
      insurerName = n;
    } else {
      const known = getInsurer(insurerId);
      if (!known) return fail("Elige la aseguradora.");
      insurerName = known.name;
    }
    const plan = oneLine(r.plan, INSURANCE_LIMITS.plan);
    if (plan === "invalid") return fail("El plan no es válido.");
    const number = oneLine(r.policyNumber, INSURANCE_LIMITS.policyMax);
    if (number === "invalid" || !number || number.length < INSURANCE_LIMITS.policyMin || !POLICY_RE.test(number)) {
      return fail("El número de afiliado o póliza no es válido.");
    }
    let expiresOn: string | null = null;
    if (r.expiresOn !== undefined && r.expiresOn !== null && r.expiresOn !== "") {
      if (typeof r.expiresOn !== "string" || !validDay(r.expiresOn)) return fail("La fecha de vencimiento no es válida.");
      expiresOn = r.expiresOn;
    }
    const notes = oneLine(r.notes, INSURANCE_LIMITS.notes);
    if (notes === "invalid") return fail(`Las notas deben tener hasta ${INSURANCE_LIMITS.notes} caracteres.`);
    const compact = number.replace(/[ ./-]/g, "").toLowerCase();
    if (out.some((p) => p.insurerId === insurerId && p.insurerName === insurerName && p.policyNumber.replace(/[ ./-]/g, "").toLowerCase() === compact)) {
      return { ok: false, code: "DUPLICATE_INSURANCE", message: "Ese seguro ya está en la lista.", index: i };
    }
    out.push({ insurerId, insurerName, plan, policyNumber: number, expiresOn, notes });
  }
  return { ok: true, value: out };
}

/** "…4567": the policy number is only shown in full to people who may see the patient's basic info. */
export function maskPolicyNumber(n: string | null | undefined): string {
  const s = (n ?? "").replace(/\s+/g, "");
  if (!s) return "";
  return s.length <= 4 ? "…" : `…${s.slice(-4)}`;
}

/** ARS and plan label. */
export function insuranceLabel(p: Pick<InsurancePolicy, "insurerName" | "plan">): string {
  return p.plan ? `${p.insurerName} · ${p.plan}` : p.insurerName;
}

/** Whether a policy has expired. */
export function insuranceExpired(p: Pick<InsurancePolicy, "expiresOn">, today: string): boolean {
  return Boolean(p.expiresOn && p.expiresOn < today);
}

/** "Principal" / "Secundario". */
export function insurancePriorityLabel(index: number): string {
  return index === 0 ? "Principal" : "Secundario";
}

/** Audit text for a change: who edits is in the log row; here old → new with the policy number masked. */
export function insuranceAuditDiff(before: readonly InsurancePolicy[], after: readonly InsurancePolicy[]): string {
  const one = (p: InsurancePolicy | undefined) => (p ? `${p.insurerName}${p.plan ? ` (${p.plan})` : ""} ${maskPolicyNumber(p.policyNumber)}${p.expiresOn ? ` vence ${p.expiresOn}` : ""}` : "ninguno");
  const parts: string[] = [];
  for (let i = 0; i < Math.max(before.length, after.length); i++) {
    const a = before[i];
    const b = after[i];
    if (JSON.stringify(a ?? null) === JSON.stringify(b ?? null)) continue;
    parts.push(`${i === 0 ? "principal" : "secundario"}: ${one(a)} → ${one(b)}`);
  }
  return parts.length ? `insurance ${parts.join("; ")}` : "insurance sin cambios";
}
