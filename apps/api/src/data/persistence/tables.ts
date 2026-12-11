/**
 * Step 16 — table mappings between the in-memory stores and Postgres (Prisma).
 *
 * Each TableSpec knows how to turn the current in-memory state into plain,
 * JSON-comparable rows (`collect`) and how to rebuild the in-memory state from
 * database rows (`hydrateAll`, below). The PrismaDataBackend diffs collected rows
 * against what it last wrote and applies only the changes, in one transaction.
 */
import type {
  Booking,
  DoctorProfile,
  PracticeLocation,
  Review,
  SlotRecord,
  WeeklyHours,
  AvailabilityException,
  ScheduleBlock,
  PlanInterval,
  Gender,
} from "@doctoresrd/shared";
import { SPECIALTY_CATALOG, type InsurancePolicy } from "@doctoresrd/shared";
import { bookings, doctors, reviews } from "../fake";
import {
  decryptSecret,
  encryptSecretStable,
  isEncryptedSecret,
  rememberStoredCiphertext,
} from "../../services/tokenCrypto";
import { doctorCreatedAt, doctorUpdatedAt, doctorCredentials, passwordResetTokens, type DoctorCredential, type PasswordResetToken } from "../authStore";
import {
  listProcessedStripeKeys,
  listSubscriptionRecords,
  paymentEvents,
  replaceBillingState,
  type PaymentEventRecord,
  type SubscriptionRecord,
} from "../billingStore";
import { listPaymentGrace, resetPaymentGraceForTests, setPaymentGraceUntil } from "../planGrace";
import {
  listBookingEventIds,
  listCalendarConnections,
  replaceCalendarState,
  type CalendarConnection,
} from "../calendarStore";
import { availabilityExceptions, listAllSlots, replaceAllSlots } from "../slotStore";
import { scheduleBlocks } from "../blockStore";
import { problemReports, type StoredProblemReport } from "../reportStore";
import { doctorLoginIpHashes } from "../../services/reviewSecurity";
import {
  accountResetTokens,
  facilities,
  patients,
  type AccountResetToken,
  type FacilityRecord,
  type PatientRecord,
} from "../accountStore";

/** A database row as a plain object. */
export type Row = Record<string, unknown>;

/** Tables mirrored from memory to Postgres. */
export type TableName =
  | "doctor"
  | "patient"
  | "facility"
  | "practiceLocation"
  | "weeklyHours"
  | "slot"
  | "availabilityException"
  | "scheduleBlock"
  | "booking"
  | "review"
  | "paymentEvent"
  | "problemReport"
  | "stripeProcessedKey"
  | "passwordResetToken";

/** How one table is collected from memory and written to Postgres. */
export type TableSpec = {
  /** Prisma delegate name (prisma[name]). */
  name: TableName;
  /** Primary key field. */
  key: string;
  /** ISO timestamp fields → Date when writing. */
  dateFields?: string[];
  /** YYYY-MM-DD fields → Date (UTC midnight) for @db.Date columns. */
  dateOnlyFields?: string[];
  /** Nullable Json fields (null → Prisma.DbNull). */
  nullableJsonFields?: string[];
  /** Current in-memory state as rows. */
  collect(ctx: CollectContext): Row[];
};

/** Lookups shared by every table during one collect pass. */
export type CollectContext = {
  doctorIds: Set<string>;
  locationIds: Set<string>;
  patientIds: Set<string>;
  /** Called once per skipped row (orphan / invalid), for a warning log. */
  skip(table: TableName, id: string, reason: string): void;
};

const SPEC_BY_ID = new Map(SPECIALTY_CATALOG.map((s) => [s.id, s]));

/** undefined → null (Prisma distinguishes them). */
function orNull<T>(v: T | undefined | null): T | null {
  return v === undefined || v === null || (typeof v === "number" && Number.isNaN(v)) ? null : v;
}

/** Valid date value → ISO string, else null. */
function isoOrNull(v: unknown): string | null {
  if (v === undefined || v === null || v === "") return null;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** YYYY-MM-DD part of an ISO date. */
function dateKey(v: string): string {
  return String(v).slice(0, 10);
}

/** Stable id of a weekly-hours row. */
function weeklyHoursId(h: WeeklyHours): string {
  return `wh_${h.locationId}_${h.dayOfWeek}_${h.openTime}_${h.closeTime}`;
}

/** Context shared by the row collectors (e.g. which tables to skip). */
export function buildCollectContext(skip: CollectContext["skip"]): CollectContext {
  const doctorIds = new Set<string>();
  const locationIds = new Set<string>();
  for (const d of doctors) {
    doctorIds.add(d.id);
    for (const l of d.locations) locationIds.add(l.id);
  }
  const patientIds = new Set(patients.map((p) => p.id));
  return { doctorIds, locationIds, patientIds, skip };
}

// ---------------------------------------------------------------- doctors ----

function doctorRows(ctx: CollectContext): Row[] {
  const creds = new Map<string, DoctorCredential>(doctorCredentials.map((c) => [c.doctorId, c]));
  const subs = new Map<string, SubscriptionRecord>(listSubscriptionRecords());
  const grace = new Map<string, string>(listPaymentGrace());
  const cal = new Map<string, CalendarConnection>(listCalendarConnections().map((c) => [c.doctorId, c]));
  const rows: Row[] = [];
  for (const d of doctors) {
    if (!SPEC_BY_ID.has(d.specialtyId)) {
      ctx.skip("doctor", d.id, `unknown specialty ${d.specialtyId}`);
      continue;
    }
    const spec = SPEC_BY_ID.get(d.specialtyId)!;
    const subOk = d.subspecialtyId && spec.subspecialties.some((s) => s.id === d.subspecialtyId);
    const cred = creds.get(d.id);
    const rec = subs.get(d.id);
    const conn = cal.get(d.id);
    rows.push({
      id: d.id,
      email: String(cred?.email ?? d.email ?? `${d.id}@sin-correo.invalid`).toLowerCase(),
      passwordHash: cred?.passwordHash ?? "",
      sessionVersion: cred?.sessionVersion ?? 0,
      termsVersion: cred?.termsVersion ?? null,
      termsAcceptedAt: isoOrNull(cred?.termsAcceptedAt),
      name: d.name,
      gender: orNull(d.gender),
      photoUrl: orNull(d.photoUrl),
      coverUrl: orNull(d.coverUrl),
      websiteUrl: orNull(d.websiteUrl),
      publicationsUrl: orNull(d.publicationsUrl),
      instagramUrl: orNull(d.instagramUrl),
      whatsappNumber: orNull(d.whatsappNumber),
      whatsappPublic: Boolean(d.whatsappPublic && d.whatsappNumber),
      bio: orNull(d.bio),
      education: d.education ?? [],
      specialtyId: d.specialtyId,
      subspecialtyId: subOk ? d.subspecialtyId : null,
      languages: d.languages ?? [],
      active: d.active !== false,
      hiddenFromPublic: Boolean(d.hidden),
      boostEnabled: Boolean(d.isBoosted),
      boostExpiresAt: isoOrNull(d.boostExpiresAt),
      exequaturNumber: orNull(d.exequaturNumber),
      exequaturSpecialtyId: orNull(d.exequaturSpecialtyId),
      verificationStatus: d.verificationStatus ?? "none",
      licenseVerifiedUntil: isoOrNull(d.licenseVerifiedUntil),
      subscriptionStatus: d.subscriptionStatus ?? "none",
      ratingsAvg: Number.isFinite(d.ratingsAvg) ? d.ratingsAvg : 0,
      ratingsCount: Number.isFinite(d.ratingsCount) ? Math.round(d.ratingsCount) : 0,
      scheduleFullness: Number.isFinite(d.scheduleFullness) ? d.scheduleFullness : 0,
      hasSubscriptionRecord: Boolean(rec),
      planInterval: orNull(rec?.plan),
      subscriptionRenewsAt: isoOrNull(rec?.renewsAt),
      subscriptionCancelAtPeriodEnd: Boolean(rec?.cancelAtPeriodEnd),
      subscriptionCancelRequestedAt: isoOrNull(rec?.cancelRequestedAt),
      stripeSubscriptionId: orNull(rec?.stripeSubscriptionId),
      endedStripeSubscriptionId: orNull(rec?.endedStripeSubscriptionId),
      lastSubscriptionEventAt: orNull(rec?.lastSubscriptionEventAt),
      paymentFailedAt: isoOrNull(rec?.paymentFailedAt),
      paymentGraceUntil: isoOrNull(grace.get(d.id)),
      // Encrypted at rest (AES-256-GCM, TOKEN_ENCRYPTION_KEY); plaintext only in memory.
      googleCalendarRefreshToken: conn ? encryptSecretStable(conn.refreshToken) : null,
      googleCalendarEmail: conn ? conn.email : null,
      googleCalendarConnectedAt: conn ? isoOrNull(conn.connectedAt) : null,
      googleCalendarFake: Boolean(conn?.fake),
      loginIpHashes: doctorLoginIpHashes.get(d.id) ?? [],
    });
  }
  return rows;
}

/** Practice location rows. */
function locationRows(): Row[] {
  const rows: Row[] = [];
  const seen = new Set<string>();
  for (const d of doctors) {
    d.locations.forEach((l, i) => {
      if (seen.has(l.id)) return;
      seen.add(l.id);
      rows.push({
        id: l.id,
        doctorId: d.id,
        name: l.name,
        address: l.address ?? "",
        city: orNull(l.city),
        lat: orNull(l.lat),
        lng: orNull(l.lng),
        phone: orNull(l.phone),
        sortOrder: i,
      });
    });
  }
  return rows;
}

/** Weekly opening-hours rows. */
function weeklyHoursRows(ctx: CollectContext): Row[] {
  const rows: Row[] = [];
  for (const d of doctors) {
    const own = new Set(d.locations.map((l) => l.id));
    d.hours.forEach((h, i) => {
      // Hours for a consultorio that doesn't exist (any more) can't be stored.
      if (!own.has(h.locationId)) return;
      rows.push({
        id: weeklyHoursId(h),
        locationId: h.locationId,
        weekday: h.dayOfWeek,
        openTime: h.openTime,
        closeTime: h.closeTime,
        sortOrder: i,
      });
    });
  }
  void ctx;
  return rows;
}

/** Appointment slot rows. */
function slotRows(ctx: CollectContext): Row[] {
  const rows: Row[] = [];
  for (const s of listAllSlots()) {
    if (!ctx.doctorIds.has(s.doctorId) || !ctx.locationIds.has(s.locationId)) {
      ctx.skip("slot", s.id, "doctor or consultorio missing");
      continue;
    }
    rows.push({ id: s.id, doctorId: s.doctorId, locationId: s.locationId, start: isoOrNull(s.start), end: isoOrNull(s.end), status: s.status });
  }
  return rows;
}

/** Schedule exception rows. */
function exceptionRows(ctx: CollectContext): Row[] {
  const rows: Row[] = [];
  for (const ex of availabilityExceptions) {
    if (!ctx.doctorIds.has(ex.doctorId) || (ex.locationId && !ctx.locationIds.has(ex.locationId))) {
      ctx.skip("availabilityException", ex.id, "doctor or consultorio missing");
      continue;
    }
    rows.push({
      id: ex.id,
      doctorId: ex.doctorId,
      locationId: orNull(ex.locationId),
      date: dateKey(ex.date),
      type: ex.type,
      openTime: orNull(ex.openTime),
      closeTime: orNull(ex.closeTime),
      note: orNull(ex.note),
    });
  }
  return rows;
}

/** Schedule block rows. */
function blockRows(ctx: CollectContext): Row[] {
  const rows: Row[] = [];
  for (const b of scheduleBlocks) {
    if (!ctx.doctorIds.has(b.doctorId) || (b.locationId && !ctx.locationIds.has(b.locationId))) {
      ctx.skip("scheduleBlock", b.id, "doctor or consultorio missing");
      continue;
    }
    rows.push({
      id: b.id,
      doctorId: b.doctorId,
      locationId: orNull(b.locationId),
      startDate: dateKey(b.startDate),
      endDate: dateKey(b.endDate),
      allDay: Boolean(b.allDay),
      startTime: orNull(b.startTime),
      endTime: orNull(b.endTime),
      note: orNull(b.note),
      createdAt: isoOrNull(b.createdAt) ?? new Date(0).toISOString(),
    });
  }
  return rows;
}

/** Booking rows. */
function bookingRows(ctx: CollectContext): Row[] {
  const events = new Map(listBookingEventIds());
  const rows: Row[] = [];
  for (const b of bookings) {
    if (!ctx.doctorIds.has(b.doctorId)) {
      ctx.skip("booking", b.id, "doctor missing");
      continue;
    }
    const ev = events.get(b.id);
    rows.push({
      id: b.id,
      doctorId: b.doctorId,
      locationId: b.locationId,
      slotId: b.slotId,
      start: isoOrNull(b.start),
      end: isoOrNull(b.end),
      calendarRevision: b.calendarRevision ?? 0,
      patientName: b.patientName,
      phone: b.phone,
      email: b.email,
      status: b.status,
      cancelledAt: isoOrNull(b.cancelledAt),
      cancellationReason: orNull(b.cancellationReason),
      cancelledBy: orNull(b.cancelledBy),
      patientId: orNull(b.patientId),
      cedula: orNull(b.cedula),
      cedulaIsGuardian: Boolean(b.cedulaIsGuardian),
      googleEventId: ev ? ev.eventId : null,
      googleEventFake: Boolean(ev?.fake),
      createdAt: isoOrNull(b.createdAt) ?? new Date(0).toISOString(),
    });
  }
  return rows;
}

/** Review rows. */
function reviewRows(ctx: CollectContext): Row[] {
  const rows: Row[] = [];
  for (const r of reviews) {
    if (!ctx.doctorIds.has(r.doctorId)) {
      ctx.skip("review", r.id, "doctor missing");
      continue;
    }
    rows.push({
      id: r.id,
      doctorId: r.doctorId,
      bookingId: orNull(r.bookingId),
      patientId: r.patientId && ctx.patientIds.has(r.patientId) ? r.patientId : null,
      stars: Number.isInteger(r.stars) ? r.stars : 0,
      comment: r.comment,
      patientDisplayName: r.patientDisplayName,
      tags: r.tags ?? [],
      status: r.status,
      hidden: false,
      submitterIpHash: orNull(r.submitterIpHash),
      submitterFingerprint: orNull(r.submitterFingerprint),
      createdAt: isoOrNull(r.createdAt) ?? new Date(0).toISOString(),
    });
  }
  return rows;
}

/** Payment event rows. */
function paymentEventRows(ctx: CollectContext): Row[] {
  return paymentEvents.map((e) => ({
    id: e.id,
    // Events outlive deleted doctors (FK is ON DELETE SET NULL).
    doctorId: e.doctorId && ctx.doctorIds.has(e.doctorId) ? e.doctorId : null,
    stripeEventId: orNull(e.stripeEventId),
    type: e.type,
    payload: e.payload === undefined ? null : e.payload,
    createdAt: isoOrNull(e.createdAt) ?? new Date(0).toISOString(),
  }));
}

/** Problem report rows. */
function problemReportRows(): Row[] {
  return problemReports.map((r) => ({
    id: r.id,
    type: r.type,
    description: r.description,
    contactEmail: orNull(r.contactEmail),
    pageUrl: orNull(r.pageUrl),
    userAgent: orNull(r.userAgent),
    userId: orNull(r.userId),
    userRole: orNull(r.userRole),
    submitterIpHash: orNull(r.submitterIpHash),
    emailSent: Boolean(r.emailSent),
    resolved: Boolean(r.resolved),
    resolvedAt: isoOrNull(r.resolvedAt),
    createdAt: isoOrNull(r.createdAt) ?? new Date(0).toISOString(),
  }));
}

/** Processed Stripe webhook key rows. */
function stripeKeyRows(): Row[] {
  return listProcessedStripeKeys().map((key) => ({ key }));
}

/** Password reset token rows (hashes only). */
function resetTokenRows(ctx: CollectContext): Row[] {
  const rows: Row[] = [];
  for (const t of passwordResetTokens) {
    if (!ctx.doctorIds.has(t.doctorId)) continue;
    rows.push({ token: t.token, accountType: "doctor", doctorId: t.doctorId, accountId: null, expiresAt: new Date(t.expiresAt).toISOString() });
  }
  for (const t of accountResetTokens) {
    rows.push({ token: t.token, accountType: t.accountType, doctorId: null, accountId: t.accountId, expiresAt: new Date(t.expiresAt).toISOString() });
  }
  return rows;
}

// ------------------------------------------------- patients / facilities ----

function patientRows(): Row[] {
  return patients.map((p) => ({
    id: p.id,
    email: p.email ? p.email.toLowerCase() : null,
    cedula: p.cedula ?? null,
    passwordHash: orNull(p.passwordHash),
    name: p.name,
    phone: orNull(p.phone),
    birthDate: orNull(p.birthDate),
    photoUrl: orNull(p.photoUrl),
    bloodType: orNull(p.bloodType),
    medicalConditions: p.medicalConditions ?? [],
    allergies: p.allergies ?? [],
    continuousMedications: p.continuousMedications ?? [],
    insurances: (p.insurances ?? []) as unknown as object,
    bioUpdatedAt: isoOrNull(p.bioUpdatedAt),
    bioUpdatedByName: orNull(p.bioUpdatedByName),
    active: p.active !== false,
    createdByDoctorId: orNull(p.createdByDoctorId),
    isDependent: p.isDependent === true,
    guardianPatientId: orNull(p.guardianPatientId),
    guardianDoctorId: orNull(p.guardianDoctorId),
    claimedAt: isoOrNull(p.claimedAt),
    dependentHandoffAt: isoOrNull(p.dependentHandoffAt),
    sessionVersion: p.sessionVersion ?? 0,
    termsVersion: p.termsVersion ?? null,
    termsAcceptedAt: isoOrNull(p.termsAcceptedAt),
    recoveryCodeHash: p.recoveryCode?.hash ?? null,
    recoveryCodeExpiresAt: isoOrNull(p.recoveryCode?.expiresAt),
    recoveryCodeCreatedAt: isoOrNull(p.recoveryCode?.createdAt),
    recoveryCodeCreatedBy: p.recoveryCode?.createdBy ?? null,
    createdAt: isoOrNull(p.createdAt) ?? new Date(0).toISOString(),
  }));
}

/** Pharmacy/laboratory rows. */
function facilityRows(): Row[] {
  return facilities.map((f) => ({
    id: f.id,
    kind: f.kind,
    email: f.email.toLowerCase(),
    passwordHash: f.passwordHash,
    sessionVersion: f.sessionVersion ?? 0,
    termsVersion: f.termsVersion ?? null,
    termsAcceptedAt: isoOrNull(f.termsAcceptedAt),
    name: f.name,
    rnc: orNull(f.rnc),
    address: f.address ?? "",
    city: orNull(f.city),
    lat: orNull(f.lat),
    lng: orNull(f.lng),
    phone: f.phone ?? "",
    registroMercantil: orNull(f.registroMercantil),
    licenseNumber: orNull(f.licenseNumber),
    verificationStatus: f.verificationStatus ?? "none",
    verificationNote: orNull(f.verificationNote),
    verifiedAt: isoOrNull(f.verifiedAt),
    verifiedBy: orNull(f.verifiedBy),
    licenseVerifiedUntil: isoOrNull(f.licenseVerifiedUntil),
    photoUrl: orNull(f.photoUrl),
    active: f.active !== false,
    subscriptionStatus: f.subscriptionStatus ?? "none",
    subscriptionRenewsAt: isoOrNull(f.subscriptionRenewsAt),
    subscriptionCancelAtPeriodEnd: Boolean(f.subscriptionCancelAtPeriodEnd),
    paymentGraceUntil: isoOrNull(f.paymentGraceUntil),
    stripeCustomerId: orNull(f.stripeCustomerId),
    stripeSubscriptionId: orNull(f.stripeSubscriptionId),
    createdAt: isoOrNull(f.createdAt) ?? new Date(0).toISOString(),
  }));
}

/** Write order (parents first). Deletes run in reverse order. */
export const TABLES: TableSpec[] = [
  {
    name: "doctor",
    key: "id",
    dateFields: [
      "boostExpiresAt",
      "licenseVerifiedUntil",
      "subscriptionRenewsAt",
      "subscriptionCancelRequestedAt",
      "paymentFailedAt",
      "paymentGraceUntil",
      "googleCalendarConnectedAt",
    ],
    collect: doctorRows,
  },
  { name: "patient", key: "id", dateFields: ["createdAt", "bioUpdatedAt", "claimedAt", "dependentHandoffAt", "recoveryCodeExpiresAt", "recoveryCodeCreatedAt"], dateOnlyFields: ["birthDate"], collect: () => patientRows() },
  {
    name: "facility",
    key: "id",
    dateFields: ["subscriptionRenewsAt", "paymentGraceUntil", "verifiedAt", "licenseVerifiedUntil", "createdAt"],
    collect: () => facilityRows(),
  },
  { name: "practiceLocation", key: "id", collect: () => locationRows() },
  { name: "weeklyHours", key: "id", collect: weeklyHoursRows },
  { name: "slot", key: "id", dateFields: ["start", "end"], collect: slotRows },
  { name: "availabilityException", key: "id", dateOnlyFields: ["date"], collect: exceptionRows },
  { name: "scheduleBlock", key: "id", dateFields: ["createdAt"], dateOnlyFields: ["startDate", "endDate"], collect: blockRows },
  { name: "booking", key: "id", dateFields: ["start", "end", "cancelledAt", "createdAt"], collect: bookingRows },
  { name: "review", key: "id", dateFields: ["createdAt"], collect: reviewRows },
  { name: "paymentEvent", key: "id", dateFields: ["createdAt"], nullableJsonFields: ["payload"], collect: paymentEventRows },
  { name: "problemReport", key: "id", dateFields: ["resolvedAt", "createdAt"], collect: () => problemReportRows() },
  { name: "stripeProcessedKey", key: "key", collect: () => stripeKeyRows() },
  { name: "passwordResetToken", key: "token", dateFields: ["expiresAt"], collect: resetTokenRows },
];

// ---------------------------------------------------------------- hydrate ----

/**
 * "table:key" rows whose stored form must be re-written on the next flush even
 * though the in-memory value is unchanged (legacy plaintext secrets → encrypted).
 * Filled by applySnapshot, drained by the backend after each reload.
 */
const rowsNeedingRewrite = new Set<string>();

/** Ids of rows flagged for a full rewrite (cleared once taken). */
export function takeRowsNeedingRewrite(): string[] {
  const out = [...rowsNeedingRewrite];
  rowsNeedingRewrite.clear();
  return out;
}

/** Raw rows as returned by prisma.<table>.findMany() (Dates are Date objects). */
export type DbSnapshot = Record<Exclude<TableName, "patient" | "facility">, Row[]> &
  Partial<Record<"patient" | "facility", Row[]>>;

/** Date value → ISO string (undefined when invalid). */
function iso(v: unknown): string | undefined {
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "string" && v) return new Date(v).toISOString();
  return undefined;
}

/** Date value → YYYY-MM-DD. */
function dateOnly(v: unknown): string {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

/** Non-null value → string. */
function str(v: unknown): string | undefined {
  return v === null || v === undefined ? undefined : String(v);
}

/** Numeric value → number. */
function num(v: unknown): number | undefined {
  return v === null || v === undefined ? undefined : Number(v);
}

/**
 * Replace every in-memory store with the database snapshot. Fully synchronous
 * (no await), so requests never observe a half-loaded state.
 */
export function applySnapshot(db: DbSnapshot): void {
  const byOrder = (a: Row, b: Row) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0);

  const locsByDoctor = new Map<string, Row[]>();
  for (const l of db.practiceLocation) {
    const list = locsByDoctor.get(String(l.doctorId)) ?? [];
    list.push(l);
    locsByDoctor.set(String(l.doctorId), list);
  }
  const hoursByLocation = new Map<string, Row[]>();
  for (const h of db.weeklyHours) {
    const list = hoursByLocation.get(String(h.locationId)) ?? [];
    list.push(h);
    hoursByLocation.set(String(h.locationId), list);
  }

  const nextDoctors: DoctorProfile[] = [];
  const nextCreds: DoctorCredential[] = [];
  const nextSubs: Array<[string, SubscriptionRecord]> = [];
  const nextGrace: Array<[string, string]> = [];
  const nextConnections: CalendarConnection[] = [];
  const nextLoginIps: Array<[string, string[]]> = [];

  for (const r of db.doctor) {
    const id = String(r.id);
    const spec = SPEC_BY_ID.get(String(r.specialtyId));
    const sub = r.subspecialtyId ? spec?.subspecialties.find((s) => s.id === r.subspecialtyId) : undefined;
    const locRows = (locsByDoctor.get(id) ?? []).sort(byOrder);
    const locations: PracticeLocation[] = locRows.map((l) => ({
      id: String(l.id),
      doctorId: id,
      name: String(l.name),
      address: String(l.address ?? ""),
      city: str(l.city),
      lat: num(l.lat),
      lng: num(l.lng),
      phone: str(l.phone),
    }));
    const hourRows = locRows.flatMap((l) => hoursByLocation.get(String(l.id)) ?? []).sort(byOrder);
    const hours: WeeklyHours[] = hourRows.map((h) => ({
      locationId: String(h.locationId),
      dayOfWeek: Number(h.weekday),
      openTime: String(h.openTime),
      closeTime: String(h.closeTime),
    }));
    const profile: DoctorProfile = {
      id,
      name: String(r.name),
      email: String(r.email),
      gender: (r.gender as Gender | null) ?? null,
      specialtyId: String(r.specialtyId),
      specialtyName: spec?.name ?? String(r.specialtyId),
      specialtyNameEs: spec?.nameEs,
      ...(sub ? { subspecialtyId: sub.id, subspecialtyName: sub.name, subspecialtyNameEs: sub.nameEs } : {}),
      photoUrl: str(r.photoUrl),
      coverUrl: str(r.coverUrl),
      websiteUrl: str(r.websiteUrl),
      publicationsUrl: str(r.publicationsUrl),
      instagramUrl: str(r.instagramUrl),
      ...(str(r.whatsappNumber) ? { whatsappNumber: str(r.whatsappNumber), whatsappPublic: Boolean(r.whatsappPublic) } : {}),
      ratingsAvg: Number(r.ratingsAvg ?? 0),
      ratingsCount: Number(r.ratingsCount ?? 0),
      isBoosted: Boolean(r.boostEnabled),
      boostExpiresAt: iso(r.boostExpiresAt) ?? null,
      scheduleFullness: Number(r.scheduleFullness ?? 0),
      active: Boolean(r.active),
      hidden: Boolean(r.hiddenFromPublic),
      subscriptionStatus: String(r.subscriptionStatus ?? "none") as DoctorProfile["subscriptionStatus"],
      exequaturNumber: str(r.exequaturNumber),
      exequaturSpecialtyId: str(r.exequaturSpecialtyId),
      verificationStatus: String(r.verificationStatus ?? "none") as DoctorProfile["verificationStatus"],
      licenseVerifiedUntil: iso(r.licenseVerifiedUntil),
      bio: str(r.bio),
      education: Array.isArray(r.education) ? (r.education as DoctorProfile["education"]) : [],
      languages: Array.isArray(r.languages) ? (r.languages as string[]) : [],
      locations,
      hours,
    };
    nextDoctors.push(profile);
    if (r.createdAt) doctorCreatedAt.set(id, iso(r.createdAt)!);
    if (r.updatedAt) doctorUpdatedAt.set(id, iso(r.updatedAt)!);

    if (r.passwordHash) {
      nextCreds.push({ doctorId: id, email: String(r.email).toLowerCase(), passwordHash: String(r.passwordHash), sessionVersion: num(r.sessionVersion) ?? 0, termsVersion: str(r.termsVersion) ?? null, termsAcceptedAt: iso(r.termsAcceptedAt) ?? null });
    }
    if (r.hasSubscriptionRecord) {
      const rec: SubscriptionRecord = {};
      if (r.planInterval) rec.plan = r.planInterval as PlanInterval;
      if (r.subscriptionRenewsAt) rec.renewsAt = iso(r.subscriptionRenewsAt)!;
      if (r.subscriptionCancelAtPeriodEnd) rec.cancelAtPeriodEnd = true;
      if (r.subscriptionCancelRequestedAt) rec.cancelRequestedAt = iso(r.subscriptionCancelRequestedAt)!;
      if (r.stripeSubscriptionId) rec.stripeSubscriptionId = String(r.stripeSubscriptionId);
      if (r.endedStripeSubscriptionId) rec.endedStripeSubscriptionId = String(r.endedStripeSubscriptionId);
      if (r.lastSubscriptionEventAt !== null && r.lastSubscriptionEventAt !== undefined) {
        rec.lastSubscriptionEventAt = Number(r.lastSubscriptionEventAt);
      }
      if (r.paymentFailedAt) rec.paymentFailedAt = iso(r.paymentFailedAt)!;
      nextSubs.push([id, rec]);
    }
    if (r.paymentGraceUntil) nextGrace.push([id, iso(r.paymentGraceUntil)!]);
    let refreshToken: string | null = null;
    if (r.googleCalendarRefreshToken !== null && r.googleCalendarRefreshToken !== undefined) {
      const stored = String(r.googleCalendarRefreshToken);
      try {
        refreshToken = decryptSecret(stored);
        rememberStoredCiphertext(refreshToken, stored);
        // Legacy plaintext row: re-write it encrypted on the next flush.
        if (!isEncryptedSecret(stored) && encryptSecretStable(refreshToken) !== stored) {
          rowsNeedingRewrite.add(`doctor:${id}`);
        }
      } catch {
        // Wrong/missing key or tampered value: treat as disconnected (doctor reconnects).
        refreshToken = null;
      }
    }
    if (refreshToken !== null) {
      nextConnections.push({
        doctorId: id,
        refreshToken,
        email: String(r.googleCalendarEmail ?? ""),
        connectedAt: iso(r.googleCalendarConnectedAt) ?? new Date(0).toISOString(),
        ...(r.googleCalendarFake ? { fake: true } : {}),
      });
    }
    if (Array.isArray(r.loginIpHashes) && r.loginIpHashes.length) {
      nextLoginIps.push([id, r.loginIpHashes as string[]]);
    }
  }

  const nextSlots: SlotRecord[] = db.slot.map((s) => ({
    id: String(s.id),
    doctorId: String(s.doctorId),
    locationId: String(s.locationId),
    start: iso(s.start)!,
    end: iso(s.end)!,
    status: s.status as SlotRecord["status"],
  }));

  const nextExceptions: AvailabilityException[] = db.availabilityException.map((e) => ({
    id: String(e.id),
    doctorId: String(e.doctorId),
    ...(e.locationId ? { locationId: String(e.locationId) } : {}),
    date: dateOnly(e.date),
    type: e.type as AvailabilityException["type"],
    ...(e.openTime ? { openTime: String(e.openTime) } : {}),
    ...(e.closeTime ? { closeTime: String(e.closeTime) } : {}),
    ...(e.note ? { note: String(e.note) } : {}),
  }));

  const nextBlocks: ScheduleBlock[] = db.scheduleBlock.map((b) => ({
    id: String(b.id),
    doctorId: String(b.doctorId),
    locationId: (b.locationId as string | null) ?? null,
    startDate: dateOnly(b.startDate),
    endDate: dateOnly(b.endDate),
    allDay: Boolean(b.allDay),
    startTime: (b.startTime as string | null) ?? null,
    endTime: (b.endTime as string | null) ?? null,
    note: (b.note as string | null) ?? null,
    createdAt: iso(b.createdAt)!,
  }));

  const bookingEvents: Array<[string, { doctorId: string; eventId: string; fake?: boolean }]> = [];
  const nextBookings: Booking[] = db.booking.map((b) => {
    if (b.googleEventId) {
      bookingEvents.push([
        String(b.id),
        { doctorId: String(b.doctorId), eventId: String(b.googleEventId), ...(b.googleEventFake ? { fake: true } : {}) },
      ]);
    }
    const out: Booking = {
      id: String(b.id),
      doctorId: String(b.doctorId),
      locationId: String(b.locationId),
      slotId: String(b.slotId),
      calendarRevision: Number(b.calendarRevision ?? 0),
      patientName: String(b.patientName),
      phone: String(b.phone),
      email: String(b.email),
      status: b.status as Booking["status"],
      start: iso(b.start)!,
      end: iso(b.end)!,
      createdAt: iso(b.createdAt)!,
    };
    if (b.cancelledAt) out.cancelledAt = iso(b.cancelledAt);
    if (b.cancellationReason) out.cancellationReason = String(b.cancellationReason);
    if (b.cancelledBy === "doctor" || b.cancelledBy === "patient") out.cancelledBy = b.cancelledBy;
    if (b.patientId) out.patientId = String(b.patientId);
    if (b.cedula) out.cedula = String(b.cedula);
    if (b.cedulaIsGuardian) out.cedulaIsGuardian = true;
    return out;
  });

  const nextReviews: Review[] = db.review.map((r) => {
    const out: Review = {
      id: String(r.id),
      doctorId: String(r.doctorId),
      comment: String(r.comment),
      patientDisplayName: String(r.patientDisplayName),
      createdAt: iso(r.createdAt)!,
      tags: Array.isArray(r.tags) ? (r.tags as string[]) : [],
      status: r.status as Review["status"],
    };
    if (r.stars) out.stars = Number(r.stars);
    if (r.bookingId) out.bookingId = String(r.bookingId);
    if (r.patientId) out.patientId = String(r.patientId);
    if (r.submitterIpHash) out.submitterIpHash = String(r.submitterIpHash);
    if (r.submitterFingerprint) out.submitterFingerprint = String(r.submitterFingerprint);
    return out;
  });

  const nextPaymentEvents: PaymentEventRecord[] = db.paymentEvent.map((e) => ({
    id: String(e.id),
    doctorId: (e.doctorId as string | null) ?? null,
    stripeEventId: (e.stripeEventId as string | null) ?? null,
    type: String(e.type),
    payload: e.payload ?? null,
    createdAt: iso(e.createdAt)!,
  }));

  const nextReports: StoredProblemReport[] = db.problemReport.map((r) => {
    const out: StoredProblemReport = {
      id: String(r.id),
      type: r.type as StoredProblemReport["type"],
      description: String(r.description),
      resolved: Boolean(r.resolved),
      resolvedAt: iso(r.resolvedAt) ?? null,
      createdAt: iso(r.createdAt)!,
      emailSent: Boolean(r.emailSent),
    };
    if (r.contactEmail) out.contactEmail = String(r.contactEmail);
    if (r.pageUrl) out.pageUrl = String(r.pageUrl);
    if (r.userAgent) out.userAgent = String(r.userAgent);
    if (r.userId) out.userId = String(r.userId);
    if (r.userRole) out.userRole = r.userRole as StoredProblemReport["userRole"];
    if (r.submitterIpHash) out.submitterIpHash = String(r.submitterIpHash);
    return out;
  });

  const nextTokens: PasswordResetToken[] = [];
  const nextAccountTokens: AccountResetToken[] = [];
  for (const t of db.passwordResetToken) {
    const expiresAt = (t.expiresAt as Date).getTime();
    const type = String(t.accountType ?? "doctor");
    if (type === "patient" || type === "facility") {
      if (t.accountId) nextAccountTokens.push({ token: String(t.token), accountType: type, accountId: String(t.accountId), expiresAt });
    } else if (t.doctorId) {
      nextTokens.push({ token: String(t.token), doctorId: String(t.doctorId), expiresAt });
    }
  }

  const nextPatients: PatientRecord[] = (db.patient ?? []).map((p) => ({
    id: String(p.id),
    email: p.email ? String(p.email).toLowerCase() : null,
    cedula: str(p.cedula) ?? null,
    passwordHash: str(p.passwordHash) ?? null,
    name: String(p.name),
    phone: str(p.phone) ?? null,
    birthDate: p.birthDate ? dateOnly(p.birthDate) : null,
    photoUrl: str(p.photoUrl) ?? null,
    bloodType: str(p.bloodType) ?? null,
    medicalConditions: Array.isArray(p.medicalConditions) ? (p.medicalConditions as string[]) : [],
    allergies: Array.isArray(p.allergies) ? (p.allergies as string[]) : [],
    continuousMedications: Array.isArray(p.continuousMedications) ? (p.continuousMedications as string[]) : [],
    insurances: Array.isArray(p.insurances) ? (p.insurances as InsurancePolicy[]) : [],
    bioUpdatedAt: iso(p.bioUpdatedAt) ?? null,
    bioUpdatedByName: str(p.bioUpdatedByName) ?? null,
    active: p.active !== false,
    createdByDoctorId: str(p.createdByDoctorId) ?? null,
    isDependent: p.isDependent === true,
    guardianPatientId: str(p.guardianPatientId) ?? null,
    guardianDoctorId: str(p.guardianDoctorId) ?? null,
    claimedAt: iso(p.claimedAt) ?? null,
    dependentHandoffAt: iso(p.dependentHandoffAt) ?? null,
    sessionVersion: num(p.sessionVersion) ?? 0,
    termsVersion: str(p.termsVersion) ?? null,
    termsAcceptedAt: iso(p.termsAcceptedAt) ?? null,
    recoveryCode:
      p.recoveryCodeHash && p.recoveryCodeExpiresAt
        ? {
            hash: String(p.recoveryCodeHash),
            expiresAt: iso(p.recoveryCodeExpiresAt)!,
            createdAt: iso(p.recoveryCodeCreatedAt) ?? iso(p.recoveryCodeExpiresAt)!,
            createdBy: str(p.recoveryCodeCreatedBy) ?? "",
          }
        : null,
    createdAt: iso(p.createdAt) ?? new Date(0).toISOString(),
  }));

  const nextFacilities: FacilityRecord[] = (db.facility ?? []).map((f) => ({
    id: String(f.id),
    kind: f.kind === "laboratory" ? "laboratory" : "pharmacy",
    email: String(f.email).toLowerCase(),
    passwordHash: String(f.passwordHash),
    sessionVersion: num(f.sessionVersion) ?? 0,
    termsVersion: str(f.termsVersion) ?? null,
    termsAcceptedAt: iso(f.termsAcceptedAt) ?? null,
    name: String(f.name),
    rnc: str(f.rnc) ?? null,
    address: String(f.address ?? ""),
    city: str(f.city) ?? null,
    lat: num(f.lat) ?? null,
    lng: num(f.lng) ?? null,
    phone: String(f.phone ?? ""),
    registroMercantil: str(f.registroMercantil) ?? null,
    licenseNumber: str(f.licenseNumber) ?? null,
    verificationStatus: String(f.verificationStatus ?? "none"),
    verificationNote: str(f.verificationNote) ?? null,
    verifiedAt: iso(f.verifiedAt) ?? null,
    verifiedBy: str(f.verifiedBy) ?? null,
    licenseVerifiedUntil: iso(f.licenseVerifiedUntil) ?? null,
    photoUrl: str(f.photoUrl) ?? null,
    active: f.active !== false,
    subscriptionStatus: String(f.subscriptionStatus ?? "none") as FacilityRecord["subscriptionStatus"],
    subscriptionRenewsAt: iso(f.subscriptionRenewsAt) ?? null,
    subscriptionCancelAtPeriodEnd: Boolean(f.subscriptionCancelAtPeriodEnd),
    paymentGraceUntil: iso(f.paymentGraceUntil) ?? null,
    stripeCustomerId: str(f.stripeCustomerId) ?? null,
    stripeSubscriptionId: str(f.stripeSubscriptionId) ?? null,
    createdAt: iso(f.createdAt) ?? new Date(0).toISOString(),
  }));

  // ---- swap, synchronously ----
  doctors.splice(0, doctors.length, ...nextDoctors);
  doctorCredentials.splice(0, doctorCredentials.length, ...nextCreds);
  passwordResetTokens.splice(0, passwordResetTokens.length, ...nextTokens);
  accountResetTokens.splice(0, accountResetTokens.length, ...nextAccountTokens);
  patients.splice(0, patients.length, ...nextPatients);
  facilities.splice(0, facilities.length, ...nextFacilities);
  bookings.splice(0, bookings.length, ...nextBookings);
  reviews.splice(0, reviews.length, ...nextReviews);
  availabilityExceptions.splice(0, availabilityExceptions.length, ...nextExceptions);
  scheduleBlocks.splice(0, scheduleBlocks.length, ...nextBlocks);
  problemReports.splice(0, problemReports.length, ...nextReports);
  replaceAllSlots(nextSlots);
  replaceBillingState({
    subscriptions: nextSubs,
    processedKeys: db.stripeProcessedKey.map((k) => String(k.key)),
    events: nextPaymentEvents,
  });
  resetPaymentGraceForTests();
  for (const [id, until] of nextGrace) setPaymentGraceUntil(id, until);
  replaceCalendarState({ connections: nextConnections, bookingEvents });
  doctorLoginIpHashes.clear();
  for (const [id, list] of nextLoginIps) doctorLoginIpHashes.set(id, list);
}

/** findMany ordering per table, so arrays come back in a stable, natural order. */
export const LOAD_ORDER: Partial<Record<TableName, Record<string, "asc" | "desc">[]>> = {
  doctor: [{ createdAt: "asc" }, { id: "asc" }],
  patient: [{ createdAt: "asc" }, { id: "asc" }],
  facility: [{ createdAt: "asc" }, { id: "asc" }],
  practiceLocation: [{ sortOrder: "asc" }, { id: "asc" }],
  weeklyHours: [{ sortOrder: "asc" }],
  slot: [{ start: "asc" }],
  scheduleBlock: [{ createdAt: "asc" }],
  booking: [{ createdAt: "asc" }, { id: "asc" }],
  review: [{ createdAt: "asc" }, { id: "asc" }],
  paymentEvent: [{ createdAt: "asc" }, { id: "asc" }],
  problemReport: [{ createdAt: "asc" }, { id: "asc" }],
};
