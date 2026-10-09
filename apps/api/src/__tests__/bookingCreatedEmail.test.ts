/** Item 5: confirmation email to the patient + notice to the doctor on a new booking. */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { Booking } from "@doctoresrd/shared";
import { getDoctor } from "../data/fake";
import { ensureAuthSeeded } from "../data/authStore";
import { buildBookingConfirmationEmail, buildDoctorNewBookingEmail } from "../services/bookingEmails";
import { notifyBookingCreated } from "../services/bookingCreatedNotify";
import { resetMailHttpClient, setMailHttpClient } from "../services/mail";

const saved = { RESEND_API_KEY: process.env.RESEND_API_KEY, MAIL_FROM: process.env.MAIL_FROM };
let sent: Array<{ to: string[]; subject: string; text: string; html?: string }> = [];

function mailOn() {
  process.env.RESEND_API_KEY = "re_test_key";
  process.env.MAIL_FROM = "DoctoresRD <citas@doctoresrd.com>";
  setMailHttpClient({
    fetch: (async (_u: unknown, init?: { body?: unknown }) => {
      sent.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ id: "em_1" }), { status: 200 });
    }) as typeof fetch,
  });
}
afterEach(() => {
  sent = [];
  resetMailHttpClient();
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

// 2026-11-03 14:30 UTC = 10:30 a. m. in the Dominican Republic (UTC-4, no DST).
const START = "2026-11-03T14:30:00.000Z";

function booking(over: Partial<Booking> = {}): Booking {
  const doc = getDoctor("doc-1")!;
  const loc = doc.locations[0]!;
  return {
    id: "bk-test",
    doctorId: doc.id,
    locationId: loc.id,
    slotId: "s",
    patientName: "Ana Prueba",
    phone: "829-111-2233",
    email: "ana@example.com",
    status: "confirmed",
    start: START,
    end: "2026-11-03T15:00:00.000Z",
    createdAt: START,
    ...over,
  };
}

describe("booking created emails", () => {
  it("patient builder: Spanish, DR time, doctor, address, phone of the consultorio", () => {
    const m = buildBookingConfirmationEmail({
      to: "ana@example.com",
      patientName: "Ana <x>",
      doctorName: "Dra. María",
      start: START,
      locationName: "Centro Médico",
      address: "Av. Abraham Lincoln 1, Santo Domingo",
      locationPhone: "809-555-0000",
      profileUrl: "https://www.doctoresrd.com/doctors/doc-1",
    });
    assert.match(m.subject, /^Cita confirmada con Dra\. María/);
    assert.match(m.text, /Fecha: martes, 3 de noviembre de 2026/);
    assert.match(m.text, /Hora: 10:30 a\. ?m\. \(hora de República Dominicana\)/);
    assert.match(m.text, /Dirección: Av\. Abraham Lincoln 1, Santo Domingo/);
    assert.match(m.text, /Teléfono del consultorio: 809-555-0000/);
    assert.ok(m.html!.includes("Ana &lt;x&gt;"), "escaped");
    assert.equal(m.tag, "booking_confirmed");
  });

  it("doctor builder includes the patient's contact data and dashboard link", () => {
    const m = buildDoctorNewBookingEmail({
      to: "doc@example.com",
      patientName: "Ana",
      patientPhone: "809-555-0101",
      doctorName: "Dra. María",
      start: START,
      dashboardUrl: "https://www.doctoresrd.com/doctor",
    });
    assert.match(m.subject, /^Nueva cita: Ana/);
    assert.match(m.text, /Teléfono: 809-555-0101/);
    assert.match(m.text, /\/doctor/);
    // QA copy review: same greeting and same name for the doctor area as the web UI ("Portal médico").
    assert.match(m.text, /^Hola, Dra\. María:/);
    assert.match(m.text, /portal médico/);
    assert.doesNotMatch(m.text, /área de doctor/);
  });

  it("sends to the patient and to the doctor", async () => {
    ensureAuthSeeded();
    mailOn();
    const r = await notifyBookingCreated(booking());
    assert.equal(r.patient?.sent, true);
    assert.equal(r.doctor?.sent, true);
    const doc = getDoctor("doc-1")!;
    const toPatient = sent.find((m) => m.to[0] === "ana@example.com");
    assert.ok(toPatient, "patient email");
    assert.match(toPatient!.text, new RegExp(doc.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(toPatient!.text, /hora de República Dominicana/);
    assert.ok(!toPatient!.text.includes("829-111-2233"), "patient email doesn't echo the patient phone");
    const toDoctor = sent.find((m) => m.to[0] !== "ana@example.com");
    assert.ok(toDoctor, "doctor email");
    assert.match(toDoctor!.subject, /Nueva cita: Ana Prueba/);
  });

  it("no patient email given → only the doctor is notified", async () => {
    mailOn();
    const r = await notifyBookingCreated(booking({ email: "" }));
    assert.equal(r.patient, null);
    assert.equal(sent.every((m) => m.to[0] !== ""), true);
    assert.ok(!sent.some((m) => /Cita confirmada/.test(m.subject)));
  });

  it("mail not configured → never throws", async () => {
    delete process.env.RESEND_API_KEY;
    delete process.env.MAIL_FROM;
    const r = await notifyBookingCreated(booking());
    assert.equal(r.patient?.sent, false);
  });
});
