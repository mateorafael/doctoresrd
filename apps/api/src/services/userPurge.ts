/**
 * Admin "Eliminar usuario completamente": permanently deletes ONE account (patient,
 * dependent, doctor, pharmacy or laboratory) and everything that hangs off it,
 * overriding the usual protections (HAS_BOOKINGS, append-only records / audit rows).
 *
 * Choices (documented in the PR / admin modal):
 *  - Patient: profile, photo, insurance, claim code, every record entry + attachments
 *    (whoever wrote it), alerts about them, tag history, access-log rows ABOUT them,
 *    bookings (any status; the slot reopens), reviews they wrote.
 *  - A guardian with dependents is refused (HAS_DEPENDENTS, lists them) unless the
 *    caller passes deleteDependents=true, which deletes each dependent the same way.
 *  - Doctor / laboratory: profile, media, credentials, bookings, reviews, billing events,
 *    slots / blocks / exceptions, calendar link AND every record entry they authored,
 *    including those inside other patients' records (total removal), plus the tag
 *    changes they made. Patients they created / guard keep their data, just unlinked.
 *  - Pharmacy / laboratory: fulfilment markers on prescriptions / lab orders become
 *    "Farmacia eliminada" / "Laboratorio eliminado" so the history stays coherent.
 *  - Access-log rows where the deleted user was only the ACTOR stay (ids, no names);
 *    earlier admin edit rows about the account are redacted.
 *  - Database mode: ONE Postgres transaction (append-only triggers are lifted only
 *    inside it, via a transaction-local setting). Memory mode mutates the stores.
 */
import { formatCedula, normalizeCedula, maskCedula } from "@doctoresrd/shared";
import { getAccessLog } from "../data/accessLog";
import { getReferralStore } from "../data/referralStore";
import {
  accountResetTokens,
  dependentsOf,
  facilities,
  patients,
  type FacilityRecord,
  type PatientRecord,
} from "../data/accountStore";
import { doctorCreatedAt, doctorCredentials, passwordResetTokens } from "../data/authStore";
import { paymentEvents, deleteSubscriptionRecord } from "../data/billingStore";
import { clearCalendarConnection, clearBookingEventId, getBookingEventId, getCalendarConnection } from "../data/calendarStore";
import { bookings, doctors, reviews } from "../data/fake";
import { setPaymentGraceUntil } from "../data/planGrace";
import { scheduleBlocks } from "../data/blockStore";
import { availabilityExceptions, deleteAllSlotsForDoctor, reopenSlot } from "../data/slotStore";
import { getPatientTagHistory } from "../data/patientTagHistory";
import { getRecordStore } from "../data/recordStore";
import type { PurgeSpec } from "../data/userPurge";
import { getEventRepository } from "../observability/events";
import { disconnectCalendar, removeCalendarEventForBooking } from "./googleCalendar";
import { getMediaStore, type MediaOwnerType } from "./media";
import { ADMIN_USER_TYPES, findUser, type AdminUserType } from "./adminUsers";
import { maskEmail } from "../observability/redact";
import { getSigningRepository } from "../auxiliares/signing/store";

/** Purge not allowed, with a code. */
export class PurgeError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra?: Record<string, unknown>
  ) {
    super(message);
  }
}

type PurgeDependent = { id: string; name: string };

type PurgePlan = {
  type: AdminUserType;
  id: string;
  name: string;
  /** Every patient row that will go (the user + dependents when asked). */
  patientIds: string[];
  dependents: PurgeDependent[];
  doctorId: string | null;
  facility: FacilityRecord | null;
  spec: PurgeSpec;
  bookingIds: string[];
  reviewCount: number;
  /** What the confirmation field accepts (normalized). */
  accepted: string[];
  counts: { bookings: number; reviews: number; dependents: number };
  masked: { email: string | null; cedula: string | null };
};

/** Lowercase, trimmed, single spaces (for the typed-name confirmation). */
function norm(s: string): string {
  return s.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
}

/** What a full deletion of the account would remove. */
export function planPurge(type: AdminUserType, id: string, opts: { deleteDependents?: boolean } = {}): PurgePlan {
  if (!(ADMIN_USER_TYPES as readonly string[]).includes(type)) throw new PurgeError(404, "USER_NOT_FOUND", "Usuario no encontrado.");
  const u = findUser(type, id);
  if (!u) throw new PurgeError(404, "USER_NOT_FOUND", "Usuario no encontrado.");
  const accepted = [u.name, u.email ?? "", u.cedulaDigits ?? "", u.cedulaDigits ? formatCedula(u.cedulaDigits) : "", u.rncDigits ?? ""].filter(Boolean).map(norm);

  let patientIds: string[] = [];
  let dependents: PurgeDependent[] = [];
  let doctorId: string | null = null;
  let facility: FacilityRecord | null = null;
  const authorIds: string[] = [];
  const facs: PurgeSpec["facilities"] = [];
  if (type === "patient") {
    const p = patients.find((x) => x.id === id)!;
    dependents = dependentsOf(p.id).map((d) => ({ id: d.id, name: d.name }));
    if (dependents.length && !opts.deleteDependents) {
      throw new PurgeError(409, "HAS_DEPENDENTS", "Este usuario es tutor de dependientes. Elimínalos también o desvincúlalos primero.", { dependents });
    }
    patientIds = [p.id, ...(opts.deleteDependents ? dependents.map((d) => d.id) : [])];
  } else if (type === "doctor") {
    doctorId = id;
    authorIds.push(id);
  } else {
    facility = facilities.find((x) => x.id === id) ?? null;
    if (!facility) throw new PurgeError(404, "USER_NOT_FOUND", "Usuario no encontrado.");
    facs.push({ id, kind: facility.kind });
    if (facility.kind === "laboratory") authorIds.push(id);
  }
  const emails = new Set(
    patientIds.map((pid) => patients.find((x) => x.id === pid)?.email?.toLowerCase()).filter((e): e is string => Boolean(e))
  );
  const patientSet = new Set(patientIds);
  const bookingIds = bookings
    .filter((b) => (doctorId && b.doctorId === doctorId) || (b.patientId && patientSet.has(b.patientId)) || (emails.size > 0 && emails.has((b.email ?? "").toLowerCase())))
    .map((b) => b.id);
  const reviewCount = reviews.filter((r) => (doctorId && r.doctorId === doctorId) || (r.patientId && patientSet.has(r.patientId))).length;
  const pat = type === "patient" ? patients.find((x) => x.id === id)! : null;
  return {
    type,
    id,
    name: u.name,
    patientIds,
    dependents,
    doctorId,
    facility,
    spec: { patientIds, authorIds, facilities: facs, subjectIds: [id, ...patientIds] },
    bookingIds,
    reviewCount,
    accepted,
    counts: { bookings: bookingIds.length, reviews: reviewCount, dependents: opts.deleteDependents ? dependents.length : 0 },
    masked: { email: u.email ? maskEmail(u.email) : null, cedula: pat?.cedula ? maskCedula(pat.cedula) : null },
  };
}

/** Whether the admin typed the user's name exactly. */
export function confirmationMatches(plan: PurgePlan, typed: unknown): boolean {
  if (typeof typed !== "string" || !typed.trim()) return false;
  const t = norm(typed);
  if (plan.accepted.includes(t)) return true;
  const digits = normalizeCedula(typed);
  return Boolean(digits && plan.accepted.includes(digits));
}

/** Non-identifying audit text: ids, role, counts, masked values (never name / full email / cédula). */
export function auditEntity(plan: PurgePlan, phase: "start" | "done" | "failed", extra = ""): string {
  const parts = [
    `user:${plan.type}:${plan.id} DELETE ${phase}`,
    `dependents=${plan.counts.dependents}`,
    `bookings=${plan.counts.bookings}`,
    `reviews=${plan.counts.reviews}`,
    plan.masked.email ? `email=${plan.masked.email}` : null,
    plan.masked.cedula ? `cedula=${plan.masked.cedula}` : null,
  ].filter(Boolean);
  return `${parts.join(" ")}${extra ? ` ${extra}` : ""}`.slice(0, 480);
}

type PurgeResult = {
  deleted: { type: AdminUserType; id: string; patientIds: string[] };
  counts: Record<string, number>;
};

/** Whether Postgres is in use. */
function dbMode(): boolean {
  return getRecordStore().storage === "database";
}

type PrismaTx = Record<string, { deleteMany(a: unknown): Promise<{ count: number }>; updateMany(a: unknown): Promise<{ count: number }> }> & {
  $executeRawUnsafe(sql: string, ...a: unknown[]): Promise<unknown>;
  $queryRawUnsafe(sql: string, ...a: unknown[]): Promise<unknown>;
};

/** Owners whose media must be deleted. */
function mediaOwners(plan: PurgePlan): Array<{ ownerType: MediaOwnerType; ownerId: string }> {
  return [
    ...plan.patientIds.map((id) => ({ ownerType: "patient" as const, ownerId: id })),
    ...(plan.doctorId ? [{ ownerType: "doctor" as const, ownerId: plan.doctorId }] : []),
    ...(plan.facility ? [{ ownerType: "facility" as const, ownerId: plan.facility.id }] : []),
  ];
}

/** Photo URLs to delete. */
function photoUrls(plan: PurgePlan): string[] {
  const urls: string[] = [];
  for (const id of plan.patientIds) {
    const p = patients.find((x) => x.id === id);
    if (p?.photoUrl) urls.push(p.photoUrl);
  }
  const d = plan.doctorId ? doctors.find((x) => x.id === plan.doctorId) : null;
  if (d?.photoUrl) urls.push(d.photoUrl);
  if (d?.coverUrl) urls.push(d.coverUrl);
  if (plan.facility?.photoUrl) urls.push(plan.facility.photoUrl);
  return urls;
}

/** Log prefixes to redact (no personal data stays in logs). */
function redactPrefixes(plan: PurgePlan): string[] {
  const out: string[] = [];
  for (const t of ADMIN_USER_TYPES) out.push(`user:${t}:${plan.id} `);
  for (const pid of plan.patientIds) if (pid !== plan.id) out.push(`user:patient:${pid} `);
  return out;
}

/**
 * Runs the purge. The caller has already written the audit row; throws on failure
 * (database mode: the transaction rolled back, nothing was deleted).
 */
export async function executePurge(plan: PurgePlan): Promise<PurgeResult> {
  const counts: Record<string, number> = {};
  const patientSet = new Set(plan.patientIds);
  const bookingSet = new Set(plan.bookingIds);
  const doomed = bookings.filter((b) => bookingSet.has(b.id));
  const reopen = doomed.filter((b) => !plan.doctorId && (b.status === "pending" || b.status === "confirmed"));
  const media = getMediaStore();
  const urls = photoUrls(plan);
  const owners = mediaOwners(plan);

  const runRepos = async (tx?: unknown) => {
    const rec = await getRecordStore().purgeUsers(plan.spec, tx);
    counts.entries = rec.entries;
    counts.attachments = rec.attachments;
    counts.alerts = rec.alerts;
    counts.anonymizedFulfilments = rec.anonymizedFulfilments;
    const log = await getAccessLog().purge?.(plan.patientIds, redactPrefixes(plan), tx);
    counts.accessLogDeleted = log?.deleted ?? 0;
    counts.accessLogRedacted = log?.redacted ?? 0;
    counts.tagChanges = await getPatientTagHistory().purge(plan.patientIds, plan.spec.authorIds, tx);
    counts.referrals = await getReferralStore().purge(plan.patientIds, plan.doctorId ? [plan.doctorId] : [], tx);
    counts.events = await getEventRepository().purgeSubjects(plan.spec.subjectIds, tx);
    counts.media = (await media.purgeOwned?.(owners, urls, tx)) ?? 0;
    // Auxiliares B4: signable documents / signatures / signers of the deleted patients and owners.
    const signingOwners = [plan.doctorId, plan.facility?.id].filter((x): x is string => !!x);
    counts.signableDocuments = await getSigningRepository().purge(plan.patientIds, signingOwners, tx);
  };

  if (dbMode()) {
     
    const { prisma } = require("../db/prisma") as typeof import("../db/prisma");
    await prisma.$transaction(
      async (rawTx) => {
        const tx = rawTx as unknown as PrismaTx;
        // Transaction-local: lifts the append-only triggers for THIS transaction only.
        await tx.$executeRawUnsafe(`SELECT set_config('app.user_purge', 'on', true)`);
        await runRepos(tx);
        if (plan.patientIds.length) {
          await tx.review!.deleteMany({ where: { patientId: { in: plan.patientIds } } });
        }
        if (plan.bookingIds.length) await tx.booking!.deleteMany({ where: { id: { in: plan.bookingIds } } });
        if (reopen.length) await tx.slot!.updateMany({ where: { id: { in: reopen.map((b) => b.slotId) }, status: "booked" }, data: { status: "open" } });
        if (plan.patientIds.length) {
          // Plain string references (no FK): unlink survivors.
          await tx.patient!.updateMany({ where: { guardianPatientId: { in: plan.patientIds } }, data: { guardianPatientId: null } });
          await tx.patient!.deleteMany({ where: { id: { in: plan.patientIds } } });
        }
        if (plan.doctorId) {
          await tx.patient!.updateMany({ where: { guardianDoctorId: plan.doctorId }, data: { guardianDoctorId: null } });
          await tx.patient!.updateMany({ where: { createdByDoctorId: plan.doctorId }, data: { createdByDoctorId: null } });
          await tx.paymentEvent!.deleteMany({ where: { doctorId: plan.doctorId } });
          await tx.doctor!.deleteMany({ where: { id: plan.doctorId } });
        }
        if (plan.facility) await tx.facility!.deleteMany({ where: { id: plan.facility.id } });
      },
      { timeout: 60_000, maxWait: 10_000 }
    );
  } else {
    await runRepos();
  }

  // External cleanup (best effort, never throws): calendar events of removed bookings, Google token.
  for (const b of doomed) {
    if (plan.doctorId) continue;
    if (getBookingEventId(b.id) && getCalendarConnection(b.doctorId)) await removeCalendarEventForBooking(b).catch(() => undefined);
  }
  if (plan.doctorId) await disconnectCalendar(plan.doctorId).catch(() => undefined);

  // In-memory stores (the cache the API serves from; in database mode the flush that follows
  // the request is then a no-op delete).
  for (let i = bookings.length - 1; i >= 0; i--) {
    if (bookingSet.has(bookings[i]!.id)) {
      clearBookingEventId(bookings[i]!.id);
      bookings.splice(i, 1);
    }
  }
  for (const b of reopen) reopenSlot(b.slotId);
  for (let i = reviews.length - 1; i >= 0; i--) {
    const r = reviews[i]!;
    if ((plan.doctorId && r.doctorId === plan.doctorId) || (r.patientId && patientSet.has(r.patientId))) reviews.splice(i, 1);
  }
  const keepLinks = (p: PatientRecord) => {
    if (p.guardianPatientId && patientSet.has(p.guardianPatientId)) p.guardianPatientId = null;
    if (plan.doctorId) {
      if (p.guardianDoctorId === plan.doctorId) p.guardianDoctorId = null;
      if (p.createdByDoctorId === plan.doctorId) p.createdByDoctorId = null;
    }
  };
  for (let i = patients.length - 1; i >= 0; i--) {
    if (patientSet.has(patients[i]!.id)) patients.splice(i, 1);
  }
  patients.forEach(keepLinks);
  for (let i = accountResetTokens.length - 1; i >= 0; i--) {
    const t = accountResetTokens[i]!;
    if (t.accountId === plan.id || patientSet.has(t.accountId)) accountResetTokens.splice(i, 1);
  }
  if (plan.facility) {
    const i = facilities.findIndex((f) => f.id === plan.facility!.id);
    if (i >= 0) facilities.splice(i, 1);
  }
  if (plan.doctorId) {
    const id = plan.doctorId;
    const di = doctors.findIndex((d) => d.id === id);
    if (di >= 0) doctors.splice(di, 1);
    for (let i = doctorCredentials.length - 1; i >= 0; i--) if (doctorCredentials[i]!.doctorId === id) doctorCredentials.splice(i, 1);
    for (let i = passwordResetTokens.length - 1; i >= 0; i--) if (passwordResetTokens[i]!.doctorId === id) passwordResetTokens.splice(i, 1);
    for (let i = paymentEvents.length - 1; i >= 0; i--) if (paymentEvents[i]!.doctorId === id) paymentEvents.splice(i, 1);
    for (let i = scheduleBlocks.length - 1; i >= 0; i--) if (scheduleBlocks[i]!.doctorId === id) scheduleBlocks.splice(i, 1);
    for (let i = availabilityExceptions.length - 1; i >= 0; i--) if (availabilityExceptions[i]!.doctorId === id) availabilityExceptions.splice(i, 1);
    counts.slots = deleteAllSlotsForDoctor(id);
    clearCalendarConnection(id);
    deleteSubscriptionRecord(id);
    setPaymentGraceUntil(id, null);
    doctorCreatedAt.delete(id);
  }
  counts.bookings = doomed.length;
  counts.patients = plan.patientIds.length;
  return { deleted: { type: plan.type, id: plan.id, patientIds: plan.patientIds }, counts };
}
