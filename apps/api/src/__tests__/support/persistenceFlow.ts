/**
 * Step 16 — end-to-end persistence flow over HTTP, used by
 *   - src/__tests__/dbPersistence.test.ts (local / CI Postgres, API restarted in between)
 *   - scripts/persistence-check.ts (a deployed API, e.g. InstaCloud, restarted by hand)
 *
 * writePhase(): register a doctor, edit the profile (photo, education, links,
 * subspecialty), add a consultorio + week availability, block a day, activate the
 * (fake) plan + boost, find the doctor in search, book a slot as a patient, leave
 * two reviews (accept one, decline one), file a problem report.
 * verifyPhase(): after a restart, check every piece is still there.
 */
import assert from "node:assert/strict";
import { addDaysToDateKey, drWallClockToIso, drWeekStartMonday } from "@doctoresrd/shared";

export type FlowState = {
  stamp: string;
  email: string;
  password: string;
  name: string;
  doctorId: string;
  locationId: string;
  photoUrl: string;
  weekStart: string;
  enabledStarts: string[];
  blockedDay: string;
  blockId: string;
  bookingId: string;
  bookedSlotId: string;
  acceptedReviewId: string;
  declinedReviewId: string;
  reportId: string;
  /** True when an admin approved the exequátur during writePhase (the doctor is publicly listed). */
  verified: boolean;
};

type Json = Record<string, unknown> & { [k: string]: unknown };

const DOCTOR_IP = "198.51.100.21";
const PATIENT_IP = "203.0.113.77";
const DOCTOR_ACCEPT_IP = "198.51.100.99";

// 1×1 transparent PNG
const TINY_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

export class Api {
  constructor(readonly baseUrl: string, private token?: string) {}
  withToken(token: string): Api {
    return new Api(this.baseUrl, token);
  }
  async call(method: string, path: string, body?: unknown, ip?: string): Promise<{ status: number; json: Json | Json[] | null; text: string; headers: Headers }> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
        ...(ip ? { "X-Forwarded-For": ip } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: Json | Json[] | null = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json, text, headers: res.headers };
  }
  async ok(method: string, path: string, body?: unknown, ip?: string, expect = [200, 201]): Promise<Json & Json[]> {
    const r = await this.call(method, path, body, ip);
    assert.ok(expect.includes(r.status), `${method} ${path} → ${r.status} ${r.text.slice(0, 400)}`);
    return r.json as Json & Json[];
  }
}

export type WriteOptions = {
  /**
   * Patient submits a review. Default: over HTTP from this client with its own
   * X-Forwarded-For. Behind a proxy that overwrites X-Forwarded-For (InstaCloud)
   * the patient would share the doctor's IP and the API correctly auto-rejects
   * the review as a self-review, so the check script submits it from another
   * client (inside the container).
   */
  submitReview?: (body: Record<string, unknown>, ip: string, patientToken: string) => Promise<{ id: string }>;
  /**
   * Admin credentials (default: ADMIN_USERNAME / ADMIN_PASSWORD from the environment). A doctor is only
   * publicly listed once an admin approves the exequátur, so the flow approves it right after the plan.
   */
  admin?: { username: string; password: string };
};

export async function writePhase(
  baseUrl: string,
  log: (msg: string) => void = () => undefined,
  opts: WriteOptions = {}
): Promise<FlowState> {
  const api = new Api(baseUrl);
  const stamp = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const email = `persist-${stamp}@example.test`;
  const password = `Prueba-${stamp}-1`;
  const name = `Dra. Persistencia ${stamp}`;

  const reg = await api.ok("POST", "/auth/doctor/register", { acceptTerms: true, email, password, name }, DOCTOR_IP);
  const token = String(reg.token);
  const doctorId = String((reg.doctor as Json).id);
  const doc = api.withToken(token);
  log(`registered doctor ${doctorId}`);

  await doc.ok("POST", "/doctors/me/profile", {
    bio: `Bio de prueba ${stamp}`,
    gender: "female",
    specialtyId: "spec-cardiology",
    subspecialtyId: "sub-interventional",
    languages: ["es", "en"],
    education: [{ institution: "Universidad Autónoma de Santo Domingo (UASD)", title: "Doctora en Medicina", startYear: 2008, endYear: 2014 }],
    websiteUrl: "miclinica-prueba.com",
    instagramUrl: "@draprueba",
    whatsappNumber: "(829) 555-0188",
    whatsappPublic: true,
  });
  const photo = await doc.ok("POST", "/doctors/me/photo", { mimeType: "image/png", dataBase64: TINY_PNG });
  const photoUrl = String(photo.photoUrl);
  log(`profile edited, photo ${photoUrl}`);

  const loc = await doc.ok("POST", "/doctors/me/locations", {
    name: `Consultorio ${stamp}`,
    address: "Av. Abraham Lincoln 1001, Piantini",
    city: "Santo Domingo",
    lat: 18.4719,
    lng: -69.9408,
    phone: "809-555-0199",
  });
  const locationId = String(loc.id);

  // Next week (Dominican calendar): Tue + Wed mornings open, Thursday blocked.
  const weekStart = drWeekStartMonday(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000));
  const tue = addDaysToDateKey(weekStart, 1);
  const wed = addDaysToDateKey(weekStart, 2);
  const thu = addDaysToDateKey(weekStart, 3);
  const enabledStarts = [
    drWallClockToIso(tue, "09:00"),
    drWallClockToIso(tue, "09:30"),
    drWallClockToIso(wed, "10:00"),
    drWallClockToIso(thu, "11:00"),
  ];
  const avail = await doc.ok("PUT", "/doctors/me/availability", { locationId, weekStart, enabledStarts });
  assert.equal(avail.created, 4, "4 open slots created");
  const block = await doc.ok("POST", "/doctors/me/blocks", { locationId, startDate: thu, endDate: thu, allDay: true, note: "Congreso" });
  const blockId = String(((block.block as Json) ?? block).id);
  log(`consultorio ${locationId}, 4 slots, block ${blockId}`);

  const sub = await doc.ok("POST", "/billing/subscribe", { plan: "monthly", exequaturNumber: `EX-${stamp}`.slice(0, 20), specialtyId: "spec-cardiology" });
  log(`plan: ${JSON.stringify(sub).slice(0, 120)}`);
  await doc.ok("POST", "/billing/boost", {});
  const status = await doc.ok("GET", "/billing/status");
  assert.equal(status.subscriptionStatus, "active");
  assert.equal(status.publiclyVisible, false, "paid but not listed until an admin approves the exequátur");
  const adminUser = opts.admin?.username ?? process.env.ADMIN_USERNAME;
  const adminPass = opts.admin?.password ?? process.env.ADMIN_PASSWORD;
  assert.ok(adminUser && adminPass, "writePhase needs admin credentials (opts.admin or ADMIN_USERNAME / ADMIN_PASSWORD) to approve the exequátur");
  const adminLogin = await api.ok("POST", "/auth/admin/login", { username: adminUser, password: adminPass });
  await api.withToken(String(adminLogin.token)).ok("PATCH", `/admin/verifications/${doctorId}`, { action: "approve" });
  const listed = await doc.ok("GET", "/billing/status");
  assert.equal(listed.publiclyVisible, true, "listed once the exequátur is approved");
  assert.equal(status.isBoosted, true);

  const found = await api.ok("GET", `/doctors?q=${encodeURIComponent(stamp)}`);
  assert.ok(found.some((d: Json) => d.id === doctorId), "doctor found by name in search");

  const slots = await api.ok("GET", `/doctors/${doctorId}/slots?from=${encodeURIComponent(enabledStarts[0]!)}&to=${encodeURIComponent(addDaysToDateKey(weekStart, 7) + "T04:00:00.000Z")}`);
  assert.equal(slots.length, 3, "Thursday is blocked: 3 bookable slots");
  const bookedSlotId = String(slots[0]!.id);
  const booking = await api.ok("POST", "/bookings", {
    doctorId,
    slotId: bookedSlotId,
    patientName: "Paciente Prueba",
    cedula: "001-1234567-8",
    phone: "809-555-0123",
    email: `paciente-${stamp}@example.test`,
  }, PATIENT_IP);
  const bookingId = String(booking.id);
  log(`booked ${bookingId}`);

  // Reviews need a logged-in patient account: register one (unique cédula).
  const cedula = String(Date.now() % 1e11).padStart(11, "9");
  const patientReg = await api.ok("POST", "/auth/patient/register", { acceptTerms: true,
    email: `paciente-${stamp}@example.test`,
    password: `Paciente-${stamp}-Clave`,
    name: "Paciente Prueba",
    cedula,
  }, PATIENT_IP);
  const patientToken = String(patientReg.token);
  const patient = api.withToken(patientToken);
  const submitReview =
    opts.submitReview ??
    (async (body: Record<string, unknown>, ip: string) => ({ id: String((await patient.ok("POST", "/reviews", body, ip)).id) }));
  const r1 = await submitReview({ doctorId, comment: `Muy buena atención ${stamp}`, patientDisplayName: "Paciente P.", tags: ["amable", "puntualidad"], bookingId }, PATIENT_IP, patientToken);
  const r2 = await submitReview({ doctorId, comment: `Reseña a rechazar ${stamp}`, patientDisplayName: "Otro P.", tags: ["escucha"] }, "203.0.113.78", patientToken);
  await doc.ok("POST", `/doctors/me/reviews/${r1.id}/accept`, undefined, DOCTOR_ACCEPT_IP);
  await doc.ok("POST", `/doctors/me/reviews/${r2.id}/decline`, undefined, DOCTOR_ACCEPT_IP);

  const rep = await api.ok("POST", "/reports", {
    type: "doctor_profile",
    description: `Prueba de persistencia ${stamp}: reporte de un perfil`,
    contactEmail: `reporta-${stamp}@example.test`,
    pageUrl: `https://www.doctoresrd.com/doctors/${doctorId}`,
  }, "203.0.113.79");
  log(`reviews + report ${rep.id}`);

  return {
    stamp,
    email,
    password,
    name,
    doctorId,
    locationId,
    photoUrl,
    weekStart,
    enabledStarts,
    blockedDay: thu,
    blockId,
    bookingId,
    bookedSlotId,
    acceptedReviewId: String(r1.id),
    declinedReviewId: String(r2.id),
    reportId: String(rep.id),
    verified: true,
  };
}

/** After a restart: everything written by writePhase is still there. */
export async function verifyPhase(baseUrl: string, s: FlowState, log: (msg: string) => void = () => undefined): Promise<void> {
  const api = new Api(baseUrl);
  const login = await api.ok("POST", "/auth/doctor/login", { email: s.email, password: s.password }, DOCTOR_IP);
  const doc = api.withToken(String(login.token));

  const me = await doc.ok("GET", "/doctors/me");
  assert.equal(me.name, s.name);
  assert.equal(me.bio, `Bio de prueba ${s.stamp}`);
  assert.equal(me.gender, "female");
  assert.equal(me.specialtyId, "spec-cardiology");
  assert.equal(me.subspecialtyId, "sub-interventional");
  assert.deepEqual(me.languages, ["es", "en"]);
  assert.equal((me.education as Json[])[0]!.institution, "Universidad Autónoma de Santo Domingo (UASD)");
  assert.equal((me.education as Json[])[0]!.startYear, 2008);
  assert.equal(me.websiteUrl, "https://www.miclinica-prueba.com");
  assert.equal(me.instagramUrl, "https://www.instagram.com/draprueba");
  assert.equal(me.whatsappNumber, "18295550188", "WhatsApp survives a restart (normalized digits)");
  assert.equal(me.whatsappPublic, true);
  assert.equal(me.photoUrl, s.photoUrl);
  assert.equal(me.verificationStatus, "verified", "exequátur approved by the admin in writePhase");
  assert.equal(me.exequaturNumber, `EX-${s.stamp}`.slice(0, 20));
  const locs = me.locations as Json[];
  assert.equal(locs.length, 1);
  assert.equal(locs[0]!.id, s.locationId);
  assert.equal(locs[0]!.lat, 18.4719);
  assert.equal(locs[0]!.lng, -69.9408);
  assert.ok((me.hours as Json[]).length >= 2, "weekly hours derived from the week grid");
  log("profile, consultorio, hours OK");

  // Photo bytes are served by this API (path from the stored URL, any host).
  const mediaPath = new URL(s.photoUrl).pathname;
  const media = await fetch(`${baseUrl}${mediaPath}`);
  assert.equal(media.status, 200, `photo ${mediaPath}`);
  assert.match(String(media.headers.get("content-type")), /image\/png/);
  assert.ok((await media.arrayBuffer()).byteLength > 50);
  log("photo OK");

  const found = await api.ok("GET", `/doctors?q=${encodeURIComponent(s.stamp)}`);
  const card = found.find((d: Json) => d.id === s.doctorId);
  assert.ok(card, "still in search after restart");
  assert.equal(card.isBoosted, true, "boost survived");
  const near = await api.ok("GET", `/doctors?lat=18.4719&lng=-69.9408&radiusKm=5&specialty=spec-cardiology`);
  assert.ok(near.some((d: Json) => d.id === s.doctorId), "found by location radius + specialty");

  const status = await doc.ok("GET", "/billing/status");
  assert.equal(status.subscriptionStatus, "active");
  assert.equal(status.plan, "monthly");
  assert.ok(status.subscriptionRenewsAt, "renewal date kept");
  const events = await doc.ok("GET", "/billing/events");
  assert.ok(events.some((e: Json) => e.type === "fake.subscribe"), "payment events kept");
  log("plan, boost, payment events OK");

  const bookings = await doc.ok("GET", "/doctors/me/bookings");
  const b = bookings.find((x: Json) => x.id === s.bookingId);
  assert.ok(b, "booking kept");
  assert.equal(b.status, "confirmed");
  assert.equal(b.slotId, s.bookedSlotId);

  const mySlots = await doc.ok("GET", `/doctors/me/slots?locationId=${s.locationId}`);
  assert.equal(mySlots.length, 4);
  assert.equal(mySlots.find((x: Json) => x.id === s.bookedSlotId)?.status, "booked");
  const blocks = await doc.ok("GET", "/doctors/me/blocks");
  const blockList: Json[] = Array.isArray(blocks) ? blocks : (((blocks as Json).blocks as Json[]) ?? []);
  assert.ok(blockList.some((x: Json) => x.id === s.blockId && x.note === "Congreso"), "schedule block kept");
  const pub = await api.ok("GET", `/doctors/${s.doctorId}/slots?from=${encodeURIComponent(s.enabledStarts[0]!)}&to=${encodeURIComponent(addDaysToDateKey(s.weekStart, 7) + "T04:00:00.000Z")}`);
  assert.equal(pub.length, 2, "booked slot taken + Thursday blocked → 2 bookable");
  const again = await api.call("POST", "/bookings", { doctorId: s.doctorId, slotId: s.bookedSlotId, patientName: "X", cedula: "00112345678", phone: "809-555-0000", email: "x@example.test" });
  assert.equal(again.status, 409, "the booked slot can't be booked twice after restart");
  log("slots, booking, block OK");

  const reviews = await api.ok("GET", `/doctors/${s.doctorId}/reviews`);
  assert.equal(reviews.length, 1, "only the accepted review is public");
  assert.equal(reviews[0]!.id, s.acceptedReviewId);
  assert.deepEqual(reviews[0]!.tags, ["amable", "puntualidad"]);
  assert.equal(reviews[0]!.submitterIpHash, undefined, "server-only fields never exposed");
  const pending = await doc.ok("GET", "/doctors/me/reviews/pending");
  assert.equal(pending.length, 0);
  const profile = await api.ok("GET", `/doctors/${s.doctorId}`);
  assert.equal(profile.ratingsCount, 1);
  log("reviews OK");
}

/** Admin checks (need ADMIN_USERNAME / ADMIN_PASSWORD of that API). */
export async function verifyAdmin(baseUrl: string, s: FlowState, username: string, password: string): Promise<void> {
  const api = new Api(baseUrl);
  const login = await api.ok("POST", "/auth/admin/login", { username, password });
  const admin = api.withToken(String(login.token));
  const reports = await admin.ok("GET", "/admin/reports");
  const rep = reports.find((r: Json) => r.id === s.reportId);
  assert.ok(rep, "report kept");
  assert.equal(rep.submitterIpHash, undefined);
  const row = await admin.ok("GET", `/admin/doctors/${s.doctorId}`);
  assert.equal(row.plan, "monthly");
  assert.equal(row.verificationStatus, "verified");
}
