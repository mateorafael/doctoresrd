/**
 * Admin "Usuarios": one unified, read-only view over patients, doctors, laboratories
 * and pharmacies (counters, filtered / searched / sorted list, detail) plus the
 * validation for the admin edits (cédula, birth date, phone, email).
 * Nothing here ever returns a password hash, reset token or recovery code.
 */
import {
  cedulaCheckDigitOk,
  formatCedula,
  formatRnc,
  maskCedula,
  normalizeCedula,
  parseBirthDate,
  normalizeWhatsapp,
  isMigratableAge,
  drAgeFromBirthDate,
} from "@doctoresrd/shared";
import { doctors } from "../data/fake";
import { doctorCreatedAt, doctorCredentials } from "../data/authStore";
import { maskPolicyNumber } from "@doctoresrd/shared";
import { facilities, findPatientByCedula, isPatientClaimed, patients } from "../data/accountStore";

/** Account types the admin can manage. */
export type AdminUserType = "patient" | "doctor" | "laboratory" | "pharmacy";
/** All manageable account types. */
export const ADMIN_USER_TYPES: readonly AdminUserType[] = ["patient", "doctor", "laboratory", "pharmacy"];

type AdminUserRow = {
  type: AdminUserType;
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  /** DD/MM/AAAA (patients only). */
  birthDate: string | null;
  /** Masked (***-****567-8); the full number only appears in the detail view. */
  cedulaMasked: string | null;
  rnc: string | null;
  exequatur: string | null;
  /** verified | pending | rejected | none (doctors and facilities; null for patients). */
  verificationStatus: string | null;
  /** Patients: false while "no reclamado". Everyone else: true. */
  claimed: boolean;
  /** Patients only: a dependiente (menor de 18) linked to a guardian. */
  dependent: boolean;
  active: boolean;
  createdAt: string | null;
};

type Internal = AdminUserRow & { cedulaDigits: string | null; birthIso: string | null; rncDigits: string | null };

const EPOCH = "1970-01-01T00:00:00.000Z";

/** ISO date to dd/mm/yyyy. */
function isoToDmy(iso: string | null | undefined): string | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return null;
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

/** "DD/MM/AAAA" (also D/M/AAAA, - or . separators) → "YYYY-MM-DD" or null. */
function dmyToIso(raw: string): string | null {
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(raw.trim());
  if (!m) return null;
  return `${m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
}

/** All accounts in one list. */
function collect(): Internal[] {
  const out: Internal[] = [];
  for (const p of patients) {
    out.push({
      type: "patient",
      id: p.id,
      name: p.name,
      email: p.email,
      phone: p.phone,
      birthDate: isoToDmy(p.birthDate),
      birthIso: p.birthDate,
      cedulaMasked: p.cedula ? maskCedula(p.cedula) : null,
      cedulaDigits: p.cedula,
      rnc: null,
      rncDigits: null,
      exequatur: null,
      verificationStatus: null,
      claimed: isPatientClaimed(p),
      dependent: p.isDependent === true,
      active: p.active,
      createdAt: p.createdAt,
    });
  }
  for (const d of doctors) {
    const email = doctorCredentials.find((c) => c.doctorId === d.id)?.email ?? d.email ?? null;
    out.push({
      type: "doctor",
      id: d.id,
      name: d.name,
      email,
      phone: null,
      birthDate: null,
      birthIso: null,
      cedulaMasked: null,
      cedulaDigits: null,
      rnc: null,
      rncDigits: null,
      exequatur: d.exequaturNumber ?? null,
      verificationStatus: d.verificationStatus ?? "none",
      claimed: true,
      dependent: false,
      active: d.active !== false,
      createdAt: doctorCreatedAt.get(d.id) ?? null,
    });
  }
  for (const f of facilities) {
    out.push({
      type: f.kind,
      id: f.id,
      name: f.name,
      email: f.email,
      phone: f.phone || null,
      birthDate: null,
      birthIso: null,
      cedulaMasked: null,
      cedulaDigits: null,
      rnc: f.rnc ? formatRnc(f.rnc) : null,
      rncDigits: f.rnc,
      exequatur: null,
      verificationStatus: f.verificationStatus ?? "none",
      claimed: true,
      dependent: false,
      active: f.active !== false,
      createdAt: f.createdAt,
    });
  }
  return out;
}

type AdminUserCounts = {
  total: number;
  patients: number;
  /** Subset of patients still "no reclamado". */
  unclaimedPatients: number;
  /** Subset of patients that are dependientes (menores de 18). */
  dependents: number;
  doctors: number;
  laboratories: number;
  pharmacies: number;
};

/** Accounts per type. */
export function countUsers(): AdminUserCounts {
  const c: AdminUserCounts = { total: 0, patients: 0, unclaimedPatients: 0, dependents: 0, doctors: 0, laboratories: 0, pharmacies: 0 };
  for (const u of collect()) {
    c.total += 1;
    if (u.type === "patient") {
      c.patients += 1;
      if (!u.claimed) c.unclaimedPatients += 1;
      if (u.dependent) c.dependents += 1;
    } else if (u.type === "doctor") c.doctors += 1;
    else if (u.type === "laboratory") c.laboratories += 1;
    else c.pharmacies += 1;
  }
  return c;
}

/** Admin user list filters. */
export type AdminUserQuery = {
  type?: AdminUserType;
  /** verified | pending | rejected | none (sin exequátur). */
  status?: "verified" | "pending" | "rejected" | "none";
  claimed?: boolean;
  /** true = only dependientes, false = only regular patients (doctors/facilities count as regular). */
  dependent?: boolean;
  active?: boolean;
  q?: string;
  sort?: "signup_desc" | "signup_asc";
  page?: number;
  pageSize?: number;
};

const MAX_USERS_PAGE_SIZE = 100;
const DEFAULT_USERS_PAGE_SIZE = 25;

/** Lowercase without accents. */
function fold(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/** Matches name, email, cédula or phone. */
function matches(u: Internal, qRaw: string): boolean {
  const q = qRaw.trim();
  if (!q) return true;
  const dmy = dmyToIso(q);
  // A full birth date is an exact match on the birth date and nothing else.
  if (dmy && /[/.-]/.test(q)) return u.birthIso === dmy;
  const f = fold(q);
  if (fold(u.name).includes(f)) return true;
  if (u.email && u.email.toLowerCase().includes(f)) return true;
  if (u.exequatur && fold(u.exequatur).includes(f)) return true;
  const digits = q.replace(/\D/g, "");
  if (digits.length >= 3 && /^[\d\s()+.-]+$/.test(q)) {
    if (u.phone && u.phone.replace(/\D/g, "").includes(digits)) return true;
    if (u.cedulaDigits && u.cedulaDigits.includes(digits)) return true;
    if (u.rncDigits && u.rncDigits.includes(digits)) return true;
    if (u.exequatur && u.exequatur.replace(/\D/g, "").includes(digits)) return true;
  }
  return false;
}

/** Filtered, paged user list. */
export function listUsers(query: AdminUserQuery): { items: AdminUserRow[]; total: number; page: number; pageSize: number; pages: number } {
  const pageSize = Math.min(MAX_USERS_PAGE_SIZE, Math.max(1, Math.floor(query.pageSize ?? DEFAULT_USERS_PAGE_SIZE)));
  let rows = collect();
  if (query.type) rows = rows.filter((u) => u.type === query.type);
  if (query.status) rows = rows.filter((u) => u.verificationStatus === query.status);
  if (query.claimed !== undefined) rows = rows.filter((u) => u.claimed === query.claimed);
  if (query.dependent !== undefined) rows = rows.filter((u) => u.dependent === query.dependent);
  if (query.active !== undefined) rows = rows.filter((u) => u.active === query.active);
  if (query.q) rows = rows.filter((u) => matches(u, query.q!));
  const dir = query.sort === "signup_asc" ? 1 : -1;
  rows.sort((a, b) => {
    const c = (a.createdAt ?? EPOCH).localeCompare(b.createdAt ?? EPOCH);
    return c !== 0 ? c * dir : a.id.localeCompare(b.id);
  });
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(pages, Math.max(1, Math.floor(query.page ?? 1)));
  const items = rows.slice((page - 1) * pageSize, page * pageSize).map(toRow);
  return { items, total, page, pageSize, pages };
}

/** List row of an account. */
function toRow(u: Internal): AdminUserRow {
  const { cedulaDigits: _c, birthIso: _b, rncDigits: _r, ...row } = u;
  return row;
}

type AdminUserDetail = AdminUserRow & {
  /** Full formatted cédula (###-#######-#), patients only; every view is audited. */
  cedula: string | null;
  /** YYYY-MM-DD, for the edit form. */
  birthDateIso: string | null;
  claimedAt: string | null;
  /** Dependientes: who the guardian is (patient or the creating doctor). */
  guardianName: string | null;
  termsAcceptedAt: string | null;
  address: string | null;
  city: string | null;
  licenseNumber: string | null;
  specialty: string | null;
  /** Doctors: WhatsApp (digits with country code) and whether it is shown on the public profile. */
  whatsapp: string | null;
  whatsappPublic: boolean;
  /** Patients: seguro médico (principal first), policy number masked. */
  insurances: Array<{ insurerName: string; plan: string | null; policyMasked: string; expiresOn: string | null; notes: string | null }>;
  /** Which fields the admin may edit for this type. */
  editable: Array<"cedula" | "birthDate" | "phone" | "email" | "whatsapp" | "whatsappPublic">;
};

/** Account by type and id. */
export function findUser(type: AdminUserType, id: string): Internal | undefined {
  return collect().find((u) => u.type === type && u.id === id);
}

/** Account detail for the admin. */
export function getUserDetail(type: AdminUserType, id: string): AdminUserDetail | null {
  const u = findUser(type, id);
  if (!u) return null;
  const base = toRow(u);
  const detail: AdminUserDetail = {
    ...base,
    cedula: u.cedulaDigits ? formatCedula(u.cedulaDigits) : null,
    birthDateIso: u.birthIso,
    claimedAt: null,
    guardianName: null,
    termsAcceptedAt: null,
    address: null,
    city: null,
    licenseNumber: null,
    specialty: null,
    whatsapp: null,
    whatsappPublic: false,
    insurances: [],
    editable:
      type === "patient"
        ? ["cedula", "birthDate", "phone", "email"]
        : type === "doctor"
          ? ["email", "whatsapp", "whatsappPublic"]
          : ["phone", "email"],
  };
  if (type === "patient") {
    const p = patients.find((x) => x.id === id)!;
    detail.claimedAt = p.claimedAt ?? null;
    if (p.isDependent) {
      detail.guardianName =
        (p.guardianPatientId ? patients.find((x) => x.id === p.guardianPatientId)?.name : null) ??
        (p.guardianDoctorId ? doctors.find((x) => x.id === p.guardianDoctorId)?.name : null) ??
        null;
      detail.editable = ["cedula", "birthDate", "phone"];
    }
    detail.termsAcceptedAt = p.termsAcceptedAt ?? null;
    detail.insurances = (p.insurances ?? []).map((i) => ({ insurerName: i.insurerName, plan: i.plan, policyMasked: maskPolicyNumber(i.policyNumber), expiresOn: i.expiresOn, notes: i.notes }));
  } else if (type === "doctor") {
    const d = doctors.find((x) => x.id === id)!;
    detail.specialty = d.specialtyNameEs ?? d.specialtyName ?? null;
    detail.whatsapp = d.whatsappNumber ?? null;
    detail.whatsappPublic = Boolean(d.whatsappNumber && d.whatsappPublic);
  } else {
    const f = facilities.find((x) => x.id === id)!;
    detail.address = f.address || null;
    detail.city = f.city;
    detail.licenseNumber = f.licenseNumber;
    detail.termsAcceptedAt = f.termsAcceptedAt ?? null;
  }
  return detail;
}

/* ------------------------------------------------------------------ */
/* Edits                                                               */
/* ------------------------------------------------------------------ */

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/;
const PHONE_RE = /^[+\d][\d\s().-]{6,24}$/;

/** Invalid admin edit, with a code. */
export class UserEditError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

/** Audit rows keep only the last 4 digits of a phone number. */
function maskPhoneDigits(d: string): string {
  return `…${d.slice(-4)}`;
}

type PlannedEdit = {
  field: "cedula" | "birthDate" | "phone" | "email" | "whatsapp" | "whatsappPublic";
  /** For the audit row: cédula masked, the rest as stored. */
  oldAudit: string;
  newAudit: string;
  apply: () => void;
};

/** Whether another account of the type uses the email. */
function emailTaken(type: AdminUserType, id: string, email: string): boolean {
  if (type === "patient") return patients.some((p) => p.id !== id && p.email === email);
  if (type === "doctor")
    return (
      doctorCredentials.some((c) => c.doctorId !== id && c.email === email) ||
      doctors.some((d) => d.id !== id && d.email?.toLowerCase() === email)
    );
  return facilities.some((f) => f.id !== id && f.kind === type && f.email === email);
}

/**
 * Validates every field in `body` against the user (format, check digit, uniqueness)
 * and returns the planned changes WITHOUT applying them. Throws UserEditError.
 */
export function planUserEdits(type: AdminUserType, id: string, body: Record<string, unknown>): PlannedEdit[] {
  const detail = getUserDetail(type, id);
  if (!detail) throw new UserEditError(404, "USER_NOT_FOUND", "Usuario no encontrado.");
  const allowed = new Set<string>(detail.editable);
  const known = ["cedula", "birthDate", "phone", "email", "whatsapp", "whatsappPublic"];
  const sent = known.filter((k) => k in body);
  if (sent.length === 0) throw new UserEditError(400, "NO_CHANGES", "No hay cambios para guardar.");
  for (const k of sent) {
    if (!allowed.has(k)) throw new UserEditError(400, "FIELD_NOT_EDITABLE", "Ese dato no se puede editar para este tipo de usuario.");
  }
  const plans: PlannedEdit[] = [];
  const patient = type === "patient" ? patients.find((p) => p.id === id)! : null;
  const facility = type === "pharmacy" || type === "laboratory" ? facilities.find((f) => f.id === id)! : null;

  if ("cedula" in body) {
    const digits = normalizeCedula(body.cedula);
    if (!digits) throw new UserEditError(400, "INVALID_CEDULA", "La cédula no es válida: deben ser 11 dígitos.");
    if (!cedulaCheckDigitOk(digits)) throw new UserEditError(400, "INVALID_CEDULA_CHECK_DIGIT", "La cédula no es válida: el dígito verificador no coincide.");
    const other = findPatientByCedula(digits);
    if (other && other.id !== id) throw new UserEditError(409, "CEDULA_TAKEN", "Esa cédula ya pertenece a otro paciente.");
    if (digits !== patient!.cedula) {
      plans.push({ field: "cedula", oldAudit: patient!.cedula ? maskCedula(patient!.cedula) : "—", newAudit: maskCedula(digits), apply: () => void (patient!.cedula = digits) });
    }
  }
  if ("birthDate" in body) {
    const raw = body.birthDate;
    let next: string | null;
    if (raw === null || raw === "") next = null;
    else if (typeof raw === "string") {
      const iso = dmyToIso(raw) ?? (/^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null);
      const parsed = iso ? parseBirthDate(iso) : "invalid";
      if (parsed === "invalid" || parsed === null) throw new UserEditError(400, "INVALID_BIRTH_DATE", "La fecha de nacimiento no es válida. Usa DD/MM/AAAA.");
      next = parsed;
    } else throw new UserEditError(400, "INVALID_BIRTH_DATE", "La fecha de nacimiento no es válida. Usa DD/MM/AAAA.");
    if (next !== patient!.birthDate) {
      plans.push({ field: "birthDate", oldAudit: isoToDmy(patient!.birthDate) ?? "—", newAudit: isoToDmy(next) ?? "—", apply: () => void (patient!.birthDate = next) });
    }
  }
  if ("phone" in body) {
    const raw = body.phone;
    const phone = typeof raw === "string" ? raw.trim() : raw === null ? "" : null;
    if (phone === null || phone.length > 25 || (phone && !PHONE_RE.test(phone))) throw new UserEditError(400, "INVALID_PHONE", "El teléfono no es válido.");
    if (facility && !phone) throw new UserEditError(400, "INVALID_PHONE", "El teléfono es obligatorio para farmacias y laboratorios.");
    const current = patient ? patient.phone ?? "" : facility!.phone;
    if (phone !== current) {
      plans.push({
        field: "phone",
        oldAudit: current || "—",
        newAudit: phone || "—",
        apply: () => {
          if (patient) patient.phone = phone || null;
          else facility!.phone = phone;
        },
      });
    }
  }
  if ("whatsapp" in body || "whatsappPublic" in body) {
    const d = doctors.find((x) => x.id === id)!;
    let nextNumber = d.whatsappNumber;
    if ("whatsapp" in body) {
      const parsed = normalizeWhatsapp(body.whatsapp);
      if (!parsed.ok) throw new UserEditError(400, "INVALID_WHATSAPP", "El WhatsApp no es válido: usa un número dominicano (809, 829, 849) o internacional con + y código de país.");
      nextNumber = parsed.value;
    }
    if ("whatsappPublic" in body && typeof body.whatsappPublic !== "boolean") throw new UserEditError(400, "INVALID_WHATSAPP_PUBLIC", "El valor de «público» no es válido.");
    const nextPublic = !nextNumber ? false : "whatsappPublic" in body ? body.whatsappPublic === true : Boolean(d.whatsappPublic);
    if ("whatsappPublic" in body && body.whatsappPublic === true && !nextNumber) throw new UserEditError(400, "WHATSAPP_REQUIRED", "Falta el número de WhatsApp para mostrarlo públicamente.");
    if (nextNumber !== d.whatsappNumber) {
      plans.push({ field: "whatsapp", oldAudit: d.whatsappNumber ? maskPhoneDigits(d.whatsappNumber) : "—", newAudit: nextNumber ? maskPhoneDigits(nextNumber) : "—", apply: () => void (d.whatsappNumber = nextNumber) });
    }
    if (nextPublic !== Boolean(d.whatsappNumber && d.whatsappPublic)) {
      plans.push({ field: "whatsappPublic", oldAudit: d.whatsappPublic ? "público" : "privado", newAudit: nextPublic ? "público" : "privado", apply: () => void (d.whatsappPublic = nextPublic) });
    } else if (nextNumber !== d.whatsappNumber && !nextNumber) {
      plans.push({ field: "whatsappPublic", oldAudit: d.whatsappPublic ? "público" : "privado", newAudit: "privado", apply: () => void (d.whatsappPublic = false) });
    }
  }
  if ("email" in body) {
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!email || email.length > 254 || !EMAIL_RE.test(email)) throw new UserEditError(400, "INVALID_EMAIL", "El correo no es válido.");
    if (emailTaken(type, id, email)) throw new UserEditError(409, "EMAIL_TAKEN", "Ese correo ya está en uso por otra cuenta.");
    const current = detail.email ?? "";
    if (email !== current) {
      plans.push({
        field: "email",
        oldAudit: current || "—",
        newAudit: email,
        apply: () => {
          if (patient) patient.email = email;
          else if (facility) facility.email = email;
          else {
            const cred = doctorCredentials.find((c) => c.doctorId === id);
            if (cred) cred.email = email;
            const d = doctors.find((x) => x.id === id);
            if (d) d.email = email;
          }
        },
      });
    }
  }
  if (plans.length === 0) throw new UserEditError(400, "NO_CHANGES", "No hay cambios para guardar.");
  return plans;
}


/* ------------------------------------------------------------------ */
/* Dependientes que ya cumplieron 18 y siguen sin migrar               */
/* ------------------------------------------------------------------ */

type OverdueDependentRow = {
  id: string;
  name: string;
  /** DD/MM/AAAA */
  birthDate: string;
  age: number;
  guardianName: string | null;
  guardianType: "patient" | "doctor" | null;
  /** Masked (***-****567-8); null when the dependent has no cédula yet. */
  cedulaMasked: string | null;
  /** DD/MM/AAAA: the DR calendar day of the 18th birthday. */
  turned18On: string;
  turned18Iso: string;
  /** Whole days since the 18th birthday (DR calendar). */
  daysOverdue: number;
};

type OverdueDependentsQuery = { q?: string; sort?: "overdue_desc" | "overdue_asc" | "name"; page?: number; pageSize?: number; now?: Date };

/** Leap year. */
function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/** ISO day (YYYY-MM-DD) of the 18th birthday; a 29 Feb birthday counts from 1 March (same rule as the age check). */
function eighteenthBirthdayIso(birthIso: string): string {
  const y = Number(birthIso.slice(0, 4)) + 18;
  let mo = birthIso.slice(5, 7);
  let d = birthIso.slice(8, 10);
  if (mo === "02" && d === "29" && !isLeap(y)) {
    mo = "03";
    d = "01";
  }
  return `${y}-${mo}-${d}`;
}

/**
 * Active dependents (still linked to a guardian, never migrated) who are 18+ on the Dominican
 * calendar (UTC-4). Read-only: migration rules are untouched. Cédula is always masked here.
 */
export function listOverdueDependents(query: OverdueDependentsQuery): {
  items: OverdueDependentRow[];
  total: number;
  counter: number;
  page: number;
  pageSize: number;
  pages: number;
} {
  const now = query.now ?? new Date();
  const todayDr = new Date(now.getTime() - 4 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const pageSize = Math.min(MAX_USERS_PAGE_SIZE, Math.max(1, Math.floor(query.pageSize ?? DEFAULT_USERS_PAGE_SIZE)));
  let rows: OverdueDependentRow[] = [];
  const guardianOf = (p: (typeof patients)[number]): { name: string | null; type: "patient" | "doctor" | null } => {
    const gp = p.guardianPatientId ? patients.find((x) => x.id === p.guardianPatientId) : undefined;
    if (gp) return { name: gp.name, type: "patient" };
    const gd = p.guardianDoctorId ? doctors.find((x) => x.id === p.guardianDoctorId) : undefined;
    if (gd) return { name: gd.name, type: "doctor" };
    return { name: null, type: null };
  };
  for (const p of patients) {
    if (p.isDependent !== true || !p.active || !p.birthDate) continue;
    if (!isMigratableAge(p.birthDate, now)) continue;
    const age = drAgeFromBirthDate(p.birthDate, now);
    if (age === null) continue;
    const t18 = eighteenthBirthdayIso(p.birthDate);
    const g = guardianOf(p);
    rows.push({
      id: p.id,
      name: p.name,
      birthDate: isoToDmy(p.birthDate)!,
      age,
      guardianName: g.name,
      guardianType: g.type,
      cedulaMasked: p.cedula ? maskCedula(p.cedula) : null,
      turned18On: isoToDmy(t18)!,
      turned18Iso: t18,
      daysOverdue: Math.max(0, Math.floor((Date.parse(`${todayDr}T00:00:00Z`) - Date.parse(`${t18}T00:00:00Z`)) / 86_400_000)),
    });
  }
  const counter = rows.length;
  const q = (query.q ?? "").trim();
  if (q) {
    const f = fold(q);
    const digits = q.replace(/\D/g, "");
    const byDigits = digits.length >= 3 && /^[\d\s().-]+$/.test(q);
    const cedulaOf = new Map(patients.map((p) => [p.id, p.cedula ?? ""]));
    rows = rows.filter(
      (r) =>
        fold(r.name).includes(f) ||
        (r.guardianName ? fold(r.guardianName).includes(f) : false) ||
        (byDigits && (cedulaOf.get(r.id) ?? "").includes(digits))
    );
  }
  const sort = query.sort ?? "overdue_desc";
  rows.sort((a, b) => {
    if (sort === "name") return a.name.localeCompare(b.name, "es") || a.id.localeCompare(b.id);
    const c = a.turned18Iso.localeCompare(b.turned18Iso);
    return c !== 0 ? (sort === "overdue_asc" ? -c : c) : a.id.localeCompare(b.id);
  });
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(pages, Math.max(1, Math.floor(query.page ?? 1)));
  return { items: rows.slice((page - 1) * pageSize, page * pageSize), total, counter, page, pageSize, pages };
}
