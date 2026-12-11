/** EMR phase 1 API calls (patients, pharmacies, laboratories, Buscar Paciente). */
import { request, requestBlob } from "./client";
import { isJwt, jwtSubject, storedSubject } from "../auth/cookieSession";
import { LEGAL_VERSION } from "../utils/legal";
import type { InsurancePolicy } from "../utils/insurance";
import type {
  AccessLogPage,
  CodeSystem,
  CodedItem,
  AccountAuthResponse,
  AdminFacilityRow,
  ClaimCodeCheck,
  CreateUnclaimedPatientInput,
  CreateDependentInput,
  DependentSummary,
  MigrateDependentInput,
  MigrateDependentResult,
  RecoveryCodeResult,
  FacilityAlert,
  PatientTagCategory,
  PatientTagChange,
  FacilityBillingStatus,
  FacilityKind,
  FacilitySelf,
  PatientLookupHistoryItem,
  PatientLookupResult,
  PatientSelf,
  PatientRecordView,
  PrescriptionMedication,
  RecordEntry,
  RecordEntryType,
} from "../utils/emr";

/** Account types in admin user management. */
export type AdminUserType = "patient" | "doctor" | "laboratory" | "pharmacy";
/** Accounts per type. */
export type AdminUserCounts = {
  total: number;
  patients: number;
  unclaimedPatients: number;
  dependents: number;
  doctors: number;
  laboratories: number;
  pharmacies: number;
};
/** Admin user list row. */
export type AdminUserRow = {
  type: AdminUserType;
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  birthDate: string | null;
  cedulaMasked: string | null;
  rnc: string | null;
  exequatur: string | null;
  verificationStatus: string | null;
  claimed: boolean;
  dependent: boolean;
  active: boolean;
  createdAt: string | null;
};
/** What deleting a user would remove. */
export type AdminPurgePreview = {
  type: AdminUserType;
  id: string;
  name: string;
  dependents: Array<{ id: string; name: string }>;
  counts: { bookings: number; reviews: number; dependents: number };
};

/** Admin user detail. */
export type AdminUserDetail = AdminUserRow & {
  cedula: string | null;
  birthDateIso: string | null;
  claimedAt: string | null;
  guardianName: string | null;
  termsAcceptedAt: string | null;
  address: string | null;
  city: string | null;
  licenseNumber: string | null;
  specialty: string | null;
  /** Doctors: WhatsApp digits with country code, and whether the public profile shows it. */
  whatsapp: string | null;
  whatsappPublic: boolean;
  insurances: Array<{ insurerName: string; plan: string | null; policyMasked: string; expiresOn: string | null; notes: string | null }>;
  editable: Array<"cedula" | "birthDate" | "phone" | "email" | "whatsapp" | "whatsappPublic">;
};
/** Admin user list filters. */
export type AdminUsersQuery = {
  type?: AdminUserType | "";
  status?: "verified" | "pending" | "rejected" | "none" | "";
  claimed?: "claimed" | "unclaimed" | "";
  dependent?: "dependent" | "regular" | "";
  active?: "active" | "inactive" | "";
  sort?: "signup_desc" | "signup_asc";
  q?: string;
  page?: number;
  pageSize?: number;
};
/** Page of users. */
export type AdminUsersPage = { items: AdminUserRow[]; total: number; page: number; pageSize: number; pages: number };
/** Admin edits to a user. */
export type AdminUserEdit = Partial<{ cedula: string; birthDate: string; phone: string; email: string; whatsapp: string; whatsappPublic: boolean }>;

/** Query string for GET /admin/users (empty filters are left out). */
export function adminUsersQueryString(q: AdminUsersQuery): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") sp.set(k, String(v));
  const s = sp.toString();
  return s ? `?${s}` : "";
}

/** Dependent who turned 18 and hasn't migrated. */
export type OverdueDependentRow = {
  id: string;
  name: string;
  birthDate: string;
  age: number;
  guardianName: string | null;
  guardianType: "patient" | "doctor" | null;
  cedulaMasked: string | null;
  turned18On: string;
  turned18Iso: string;
  daysOverdue: number;
};
/** Page of such dependents. */
export type OverdueDependentsPage = { items: OverdueDependentRow[]; total: number; counter: number; page: number; pageSize: number; pages: number };

/** POST /patients/:id/records body (the API validates everything again). */
export type NewRecordEntryBody = {
  type: RecordEntryType;
  title?: string;
  body?: string;
  occurredAt?: string;
  amendsEntryId?: string;
  /** Doctors: consultorio for the "Firmado por" line / receta header… */
  locationId?: string;
  /** …or a custom institution. */
  institutionName?: string;
  institutionAddress?: string;
  institutionPhone?: string;
  /** Prescription. */
  diagnosis?: string;
  medications?: PrescriptionMedication[];
  /** Lab order. */
  tests?: Array<{ name: string }>;
  reason?: string;
  urgency?: "routine" | "urgent" | "stat";
  fasting?: boolean;
  /** Notes / procedures: codes the doctor confirmed under the comment (CIE-10 / LOINC / DSM-5). */
  codes?: Array<{ system: CodeSystem; code: string }>;
  /** Nota dental. */
  teeth?: Array<{ tooth: string; surfaces: string[] }>;
  procedure?: string;
  /** Imágenes dentales. */
  imageKind?: string;
  procedureOther?: string;
  plan?: string;
  nextVisit?: string;
  /** Vaccination. */
  doseLabel?: string;
  lot?: string;
  /** Labs: who signs (bioanalista). */
  signerName?: string;
  attachments?: Array<{ fileName: string; dataBase64: string }>;
};

/** PATCH /patients/:id/bio — blood type only (tags go through add/removePatientTag). */
type MedicalBioPatch = {
  bloodType?: string | null;
};

type PatientTagResult = { patient: PatientLookupResult; change: PatientTagChange };

/** PATCH /facilities/me — changing rnc / registroMercantil / licenseNumber sends the account back to review. */
type FacilityPatch = {
  name?: string;
  address?: string;
  phone?: string;
  city?: string | null;
  rnc?: string;
  registroMercantil?: string | null;
  licenseNumber?: string;
};

/** Facility status filter. */
export type AdminFacilityStatusFilter = "pending" | "verified" | "expired" | "rejected" | "all";

/** Patient booking. */
export type PatientBookingView = {
  id: string;
  doctorId: string;
  doctorName: string;
  specialty: string | null;
  locationName: string | null;
  address: string | null;
  locationPhone: string | null;
  start: string;
  end: string;
  status: "pending" | "confirmed" | "cancelled" | "completed" | "no_show";
  cancelledAt: string | null;
  cancelledBy: "doctor" | "patient" | null;
  cancellationReason: string | null;
  canCancel: boolean;
  cedula?: string | null;
  cedulaIsGuardian?: boolean;
};

/** Access-log filters. */
export type AccessLogQuery = {
  cedula?: string;
  actorType?: string;
  actorId?: string;
  action?: string;
  /** YYYY-MM-DD (DR day). */
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
};

/** Sent with every sign-up: the explicit checkbox was ticked for this version. */
type TermsConsent = { acceptTerms: true; termsVersion: string };
/** Terms consent sent with signups. */
export const termsConsent = (): TermsConsent => ({ acceptTerms: true, termsVersion: LEGAL_VERSION });

/** POST JSON init. */
const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

/** Facility profile with billing. */
export type FacilityMe = FacilitySelf & { billing: FacilityBillingStatus };
type FacilityCheckoutResult =
  | { mode: "fake"; status: FacilityBillingStatus; message: string }
  | { mode: "stripe"; checkoutUrl: string; sessionId: string };

/** EMR, accounts and admin-user endpoints. */
export const emrApi = {
  patientRegister: (body: {
    email: string;
    cedula: string;
    password: string;
    name: string;
    phone?: string;
    birthDate?: string;
  } & TermsConsent) => request<AccountAuthResponse>("/auth/patient/register", post(body)),

  /** Sign-up with a cédula that already has a profile: is the code right? (changes nothing) */
  patientClaimVerify: (cedula: string, code: string, reservationToken?: string) =>
    request<ClaimCodeCheck>("/auth/patient/claim/verify", post({ cedula, code, reservationToken })),
  /** Claim a doctor-created profile, or recover a claimed one (new email + password). */
  patientClaimRelease: (cedula: string, reservationToken: string) =>
    request<{ ok: true }>("/auth/patient/claim/release", post({ cedula, reservationToken })),
  patientClaim: (body: { cedula: string; code: string; email: string; password: string; reservationToken?: string } & TermsConsent) =>
    request<AccountAuthResponse & { purpose: "claim" | "recovery" }>("/auth/patient/claim", post(body)),

  patientLogin: (email: string, password: string) =>
    request<AccountAuthResponse>("/auth/patient/login", post({ email, password })),

  facilityRegister: (
    kind: FacilityKind,
    body: {
      email: string;
      password: string;
      name: string;
      address: string;
      city?: string;
      phone: string;
      /** Required: 9-digit RNC or 11-digit cédula. */
      rnc: string;
      registroMercantil?: string;
      /** Required: habilitación de Salud Pública (MISPAS). */
      licenseNumber: string;
    } & TermsConsent
  ) => request<AccountAuthResponse>(`/auth/${kind}/register`, post(body)),

  facilityLogin: (kind: FacilityKind, email: string, password: string) =>
    request<AccountAuthResponse>(`/auth/${kind}/login`, post({ email, password })),

  accountPasswordReset: (role: "patient" | FacilityKind, token: string, password: string) =>
    request<{ ok: true }>(`/auth/${role}/password-reset`, post({ token, password })),

  /** "Olvidé mi contraseña": always the same generic answer (no account enumeration). */
  requestPasswordReset: (accountType: "patient" | "doctor" | FacilityKind, email: string) =>
    request<{ ok: true; message: string }>("/auth/password-forgot", post({ accountType, email })),

  /** Admin audit screen (the API logs every viewing). */
  adminAccessLog: (token: string, q: AccessLogQuery) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") qs.set(k, String(v));
    return request<AccessLogPage>(`/admin/access-log?${qs.toString()}`, {}, token);
  },
  /** Doctor: "Accesos al expediente" of a patient they can open (same gate as the record; read-only). */
  patientAccessLog: (token: string, patientId: string, page = 1) =>
    request<AccessLogPage>(`/patients/${encodeURIComponent(patientId)}/access-log?page=${page}`, {}, token),
  /** Admin: same view inside the patient detail (read-only). */
  adminPatientAccessLog: (token: string, patientId: string, page = 1) =>
    request<AccessLogPage>(`/admin/users/patient/${encodeURIComponent(patientId)}/access-log?page=${page}`, {}, token),
  /** Patient: "Quién vio mi historial" (own views excluded). */
  myAccessLog: (token: string, page = 1) => request<AccessLogPage>(`/patients/me/access-log?page=${page}`, {}, token),

  /** Admin "Usuarios". */
  adminUserCounts: (token: string) => request<AdminUserCounts>("/admin/users/counts", {}, token),
  adminUsers: (token: string, q: AdminUsersQuery) => request<AdminUsersPage>(`/admin/users${adminUsersQueryString(q)}`, {}, token),
  adminDependents18: (token: string, q: { q?: string; sort?: string; page?: number }) =>
    request<OverdueDependentsPage>(`/admin/users/dependents-18${adminUsersQueryString({ ...q, pageSize: 25 } as AdminUsersQuery)}`, {}, token),
  adminUserDetail: (token: string, type: AdminUserType, id: string) =>
    request<AdminUserDetail>(`/admin/users/${type}/${encodeURIComponent(id)}`, {}, token),
  adminUserEdit: (token: string, type: AdminUserType, id: string, edit: AdminUserEdit) =>
    request<AdminUserDetail>(`/admin/users/${type}/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(edit) }, token),
  adminUserPurgePreview: (token: string, type: AdminUserType, id: string) =>
    request<AdminPurgePreview>(`/admin/users/${type}/${encodeURIComponent(id)}/purge-preview`, {}, token),
  /** Permanent: deletes the account and ALL its data (the API re-checks the typed confirmation). */
  adminUserPurge: (token: string, type: AdminUserType, id: string, body: { confirm: string; deleteDependents?: boolean }) =>
    request<{ ok: true; counts: Record<string, number> }>(
      `/admin/users/${type}/${encodeURIComponent(id)}`,
      { method: "DELETE", body: JSON.stringify(body) },
      token
    ),
  adminUserPasswordReset: (token: string, type: AdminUserType, id: string) =>
    request<{ ok: boolean; emailed: boolean; emailTo?: string; reason?: string }>(
      `/admin/users/${type}/${encodeURIComponent(id)}/password-reset`,
      post({}),
      token
    ),

  /** Admin: email a reset link to a patient / doctor / pharmacy / laboratory account (the link is never returned). */
  adminAccountPasswordReset: (token: string, accountType: "patient" | "doctor" | FacilityKind, email: string) =>
    request<{ ok: boolean; emailed?: boolean; emailTo?: string; reason?: string; expiresAt?: string }>(
      "/admin/accounts/password-reset",
      post({ accountType, email }),
      token
    ),

  /** Términos/Privacidad: has this account accepted the current version? (any logged-in non-admin) */
  termsStatus: (token: string) =>
    request<{ version: string; accepted: boolean; acceptedVersion: string | null; acceptedAt: string | null }>("/auth/terms", {}, token),
  termsAccept: (token: string) =>
    request<{ version: string; accepted: true }>("/auth/terms/accept", post(termsConsent()), token),

  patientMe: (token: string) => request<PatientSelf>("/patients/me", {}, token),
  patientBookings: (token: string) =>
    request<{ upcoming: PatientBookingView[]; past: PatientBookingView[] }>("/patients/me/bookings", {}, token),
  patientCancelBooking: (token: string, id: string) =>
    request<{ booking: PatientBookingView; doctorNotified: boolean }>(
      `/patients/me/bookings/${encodeURIComponent(id)}/cancel`,
      post({}),
      token
    ),
  patientUpdate: (token: string, body: { phone: string | null }) =>
    request<PatientSelf>("/patients/me", { method: "PATCH", body: JSON.stringify(body) }, token),
  patientPhoto: (token: string, dataBase64: string) =>
    request<{ photoUrl: string }>("/patients/me/photo", post({ dataBase64 }), token),

  facilityMe: (token: string) => request<FacilityMe>("/facilities/me", {}, token),
  facilityUpdate: (token: string, body: FacilityPatch) =>
    request<FacilityMe>("/facilities/me", { method: "PATCH", body: JSON.stringify(body) }, token),
  facilityPhoto: (token: string, dataBase64: string) =>
    request<{ photoUrl: string }>("/facilities/me/photo", post({ dataBase64 }), token),
  facilityCheckout: (token: string, returnPath: string) =>
    request<FacilityCheckoutResult>(
      "/facilities/me/billing/checkout",
      post({
        successUrl: `${window.location.origin}${returnPath}?billing=success`,
        cancelUrl: `${window.location.origin}${returnPath}?billing=cancel`,
      }),
      token
    ),

  lookupPatient: (token: string, query: { cedula: string } | { patientId: string } | { dependentId: string }) =>
    request<PatientLookupResult>("/patients/lookup", post(query), token),
  /** Doctors: create a "no reclamado" profile when the cédula isn't found (logged). */
  createUnclaimedPatient: (token: string, body: CreateUnclaimedPatientInput) =>
    request<PatientLookupResult>("/patients/unclaimed", post(body), token),
  /** Doctors: single-use claim / recovery code, shown once (replaces the previous one). */
  generateRecoveryCode: (token: string, patientId: string) =>
    request<RecoveryCodeResult>(`/patients/${encodeURIComponent(patientId)}/recovery-code`, post({}), token),
  /** Patient: replace my own seguro médico list (principal first). */
  updateMyInsurance: (token: string, insurances: InsurancePolicy[]) =>
    request<PatientSelf>("/patients/me/insurance", { method: "PUT", body: JSON.stringify({ insurances }) }, token),
  /** Doctors: replace a patient's seguro médico list (logged: who, old → new, number masked). */
  updatePatientInsurance: (token: string, patientId: string, insurances: InsurancePolicy[]) =>
    request<PatientLookupResult>(`/patients/${encodeURIComponent(patientId)}/insurance`, { method: "PUT", body: JSON.stringify({ insurances }) }, token),
  lookupHistory: (token: string) => request<PatientLookupHistoryItem[]>("/patients/lookup/history", {}, token),

  /* Dependientes (menores de 18). */
  myDependents: (token: string) => request<DependentSummary[]>("/patients/me/dependents", {}, token),
  createMyDependent: (token: string, body: CreateDependentInput) => request<DependentSummary>("/patients/me/dependents", post(body), token),
  updateMyDependent: (token: string, id: string, body: { name?: string; cedula?: string; photoBase64?: string | null }) =>
    request<DependentSummary>(`/patients/me/dependents/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) }, token),
  myDependentRecord: (token: string, id: string) =>
    request<PatientRecordView>(`/patients/me/dependents/${encodeURIComponent(id)}/record`, {}, token),
  migrateMyDependent: (token: string, id: string, body: MigrateDependentInput) =>
    request<MigrateDependentResult>(`/patients/me/dependents/${encodeURIComponent(id)}/migrate`, post(body), token),
  /** Doctors: create a dependent only inside an opened adult patient's profile (that patient is the tutor). */
  createDependentFor: (token: string, guardianPatientId: string, body: CreateDependentInput) =>
    request<DependentSummary>(`/patients/${encodeURIComponent(guardianPatientId)}/dependents`, post(body), token),
  doctorMigrateDependent: (token: string, id: string, body: MigrateDependentInput) =>
    request<MigrateDependentResult>(`/patients/dependents/${encodeURIComponent(id)}/migrate`, post(body), token),

  /* Phase 2: expediente. Every call below is written to the access log by the API. */
  myRecord: (token: string) => request<PatientRecordView>("/patients/me/record", {}, token),
  patientRecord: (token: string, patientId: string) =>
    request<PatientRecordView>(`/patients/${encodeURIComponent(patientId)}/record`, {}, token),
  /** Doctors: keyword code suggestions for the comment being written (read-only, nothing stored). */
  suggestCodes: (token: string, text: string) =>
    request<{ suggestions: CodedItem[]; negated: string[] }>("/patients/code-suggestions", post({ text }), token),
  addRecordEntry: (token: string, patientId: string, body: NewRecordEntryBody) =>
    request<RecordEntry>(`/patients/${encodeURIComponent(patientId)}/records`, post(body), token),
  updateMedicalBio: (token: string, patientId: string, body: MedicalBioPatch) =>
    request<PatientLookupResult>(
      `/patients/${encodeURIComponent(patientId)}/bio`,
      { method: "PATCH", body: JSON.stringify(body) },
      token
    ),
  /** Doctors: add / remove one header tag (logged; kept in the tag history). */
  addPatientTag: (token: string, patientId: string, category: PatientTagCategory, tag: string) =>
    request<PatientTagResult>(`/patients/${encodeURIComponent(patientId)}/tags`, post({ category, tag }), token),
  removePatientTag: (token: string, patientId: string, category: PatientTagCategory, tag: string) =>
    request<PatientTagResult>(`/patients/${encodeURIComponent(patientId)}/tags/remove`, post({ category, tag }), token),
  prescriptionPdf: (token: string, entryId: string) => requestBlob(`/records/${encodeURIComponent(entryId)}/pdf`, token),
  /** Phase 3: pharmacy marks a prescription dispensed (once; 409 if already). */
  fulfillPrescription: (token: string, entryId: string, results?: { resultsUrl?: string; accessCode?: string; note?: string }) =>
    request<RecordEntry>(`/records/${encodeURIComponent(entryId)}/fulfill`, post(results ?? {}), token),

  /* Phase 3: admin review of pharmacies / labs (admin token). */
  adminFacilities: (token: string, status: AdminFacilityStatusFilter = "pending") =>
    request<AdminFacilityRow[]>(`/admin/facilities?status=${status}`, {}, token),
  /** Approve (or renew) needs `licenseVerifiedUntil` = "YYYY-MM-DD"; reject needs `note`. */
  adminFacilityVerification: (
    token: string,
    facilityId: string,
    action: "approve" | "reject",
    opts: { note?: string; licenseVerifiedUntil?: string } = {}
  ) =>
    request<AdminFacilityRow>(
      `/admin/facilities/${encodeURIComponent(facilityId)}/verification`,
      { method: "PATCH", body: JSON.stringify({ action, ...opts }) },
      token
    ),

  /* Phase 4: pharmacy / lab alerts (e.g. a dispensed receta was voided). */
  facilityAlerts: (token: string) => request<FacilityAlert[]>("/facilities/me/alerts", {}, token),
  markFacilityAlertRead: (token: string, alertId: string) =>
    request<FacilityAlert>(`/facilities/me/alerts/${encodeURIComponent(alertId)}/read`, post({}), token),

  attachment: (token: string, entryId: string, attachmentId: string) =>
    requestBlob(`/records/${encodeURIComponent(entryId)}/attachments/${encodeURIComponent(attachmentId)}`, token),
};

/** Save a downloaded blob under `fileName` (PDF recetas, lab attachments). */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** `sub` of a JWT (UI only: e.g. show "Corregir" on your own entries; the API decides). */
export function tokenSubject(token: string | null): string | null {
  if (!token) return null;
  // Cookie sessions: the JWT is httpOnly; its `sub` was saved at sign-in.
  return isJwt(token) ? jwtSubject(token) : storedSubject();
}

/**
 * Downscale / re-encode a picture in the browser before upload (canvas, free): keeps big phone photos
 * under the upload limits and saves bandwidth. Only images that are oversized or heavy are touched;
 * PDFs, GIFs and anything that fails to decode are returned as-is. The API compresses again (sharp).
 */
export async function prepareImageFile(file: File, maxSide = 1600, quality = 0.85): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || typeof createImageBitmap !== "function") return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size <= 300 * 1024) {
      bmp.close?.();
      return file;
    }
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/webp", quality));
    if (!blob || blob.type !== "image/webp" || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[A-Za-z0-9]+$/, "") + ".webp", { type: "image/webp" });
  } catch {
    return file;
  }
}

/** File → base64 (no data: prefix), for photo uploads. Images are downscaled first (maxSide px). */
export async function fileToBase64(file: File, maxSide = 1600, quality = 0.85): Promise<string> {
  const f = await prepareImageFile(file, maxSide, quality);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^;]+;base64,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(f);
  });
}
