/**
 * Step 16: memory ⇄ database row mapping is lossless (no DB needed).
 * Collect rows from the demo data, turn them into what Prisma would return
 * (Date objects), load them back into the stores and collect again.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TABLES, applySnapshot, buildCollectContext, type DbSnapshot, type Row } from "../data/persistence/tables";
import { doctors, reviews, bookings } from "../data/fake";
import { createDependent, getPatient, setRecoveryCode } from "../data/accountStore";
import { doctorCredentials } from "../data/authStore";
import { listAllSlots } from "../data/slotStore";
import { getSubscriptionRecord, setSubscriptionRecord, logPaymentEvent, markStripeKeyProcessed } from "../data/billingStore";
import { setPaymentGraceUntil } from "../data/planGrace";
import { setBookingEventId, setCalendarConnection } from "../data/calendarStore";
import { scheduleBlocks } from "../data/blockStore";
import { addProblemReport } from "../data/reportStore";
import { recordDoctorLoginIp } from "../services/reviewSecurity";

function collectAll(): Record<string, Row[]> {
  const ctx = buildCollectContext(() => undefined);
  const out: Record<string, Row[]> = {};
  for (const t of TABLES) out[t.name] = t.collect(ctx);
  return out;
}

function asDbRows(rows: Record<string, Row[]>): DbSnapshot {
  const snap = {} as DbSnapshot;
  for (const t of TABLES) {
    snap[t.name] = rows[t.name]!.map((r) => {
      const o: Row = JSON.parse(JSON.stringify(r));
      for (const f of [...(t.dateFields ?? []), ...(t.dateOnlyFields ?? [])]) {
        if (o[f] !== null && o[f] !== undefined) {
          o[f] = new Date(t.dateOnlyFields?.includes(f) ? `${o[f]}T00:00:00.000Z` : String(o[f]));
        }
      }
      return o;
    });
  }
  return snap;
}

describe("persistence mapping", () => {
  it("round-trips every store through database rows without losing data", () => {
    // Exercise the less common fields too.
    setSubscriptionRecord("doc-2", {
      stripeSubscriptionId: "sub_test_1",
      cancelAtPeriodEnd: true,
      cancelRequestedAt: "2026-09-01T00:00:00.000Z",
      endedStripeSubscriptionId: "sub_old",
      lastSubscriptionEventAt: 1790000000,
      paymentFailedAt: "2026-09-02T00:00:00.000Z",
    });
    setPaymentGraceUntil("doc-4", "2026-12-01T00:00:00.000Z");
    setCalendarConnection({ doctorId: "doc-1", refreshToken: "rt", email: "maria@gmail.com", connectedAt: "2026-09-03T00:00:00.000Z", fake: true });
    setBookingEventId("book-2", "doc-1", "evt-123", true);
    scheduleBlocks.push({ id: "block-x", doctorId: "doc-1", locationId: "loc-1", startDate: "2026-10-10", endDate: "2026-10-11", allDay: false, startTime: "09:00", endTime: "12:00", note: "Congreso", createdAt: "2026-09-04T00:00:00.000Z" });
    addProblemReport({ type: "other", description: "Algo no funciona bien", contactEmail: "a@b.co", userId: "doc-1", userRole: "doctor", submitterIpHash: "abc" });
    logPaymentEvent({ doctorId: "doc-1", type: "fake.subscribe", payload: { plan: "yearly" } });
    logPaymentEvent({ doctorId: null, type: "webhook.unknown" });
    markStripeKeyProcessed("evt_1");
    recordDoctorLoginIp("doc-1", "203.0.113.5");
    doctors.find((d) => d.id === "doc-3")!.hidden = true; // admin "oculto"

    const before = collectAll();
    const doctorsBefore = JSON.parse(JSON.stringify(doctors));
    const subBefore = getSubscriptionRecord("doc-2");
    assert.ok(before.doctor!.length >= 7);
    assert.ok(before.slot!.length > 0);

    applySnapshot(asDbRows(before));
    const after = collectAll();
    for (const t of TABLES) {
      assert.deepEqual(after[t.name], before[t.name], `table ${t.name}`);
    }
    // In-memory shapes the routes use are rebuilt too.
    assert.equal(doctors.length, doctorsBefore.length);
    assert.equal(doctors[0]!.specialtyNameEs, doctorsBefore[0].specialtyNameEs);
    assert.deepEqual(doctors[0]!.locations, doctorsBefore[0].locations);
    assert.deepEqual(doctors[0]!.education, doctorsBefore[0].education);
    assert.deepEqual(getSubscriptionRecord("doc-2"), subBefore);
    assert.equal(doctors.find((d) => d.id === "doc-3")!.hidden, true);
    assert.equal(before.doctor!.find((r) => r.id === "doc-3")!.hiddenFromPublic, true);
    assert.ok(doctorCredentials.some((c) => c.doctorId === "doc-1"));
    assert.ok(reviews.some((r) => r.id === "rev-9" && r.status === "pending"));
    assert.ok(bookings.some((b) => b.id === "book-2"));
    assert.ok(listAllSlots().length > 0);
  });
});


it("adult handoff survives reload without letting cache flush own the private reservation columns", () => {
  const p = createDependent({ name: "Adulto", birthDate: "2000-01-01", cedula: "40299999999", guardianPatientId: "pat-1", guardianDoctorId: "doc-1" });
  p.dependentHandoffAt = new Date().toISOString(); setRecoveryCode(p, "code-hash", "pat-1");
  const rows = collectAll(), snapshot = asDbRows(rows);
  const stored = snapshot.patient!.find((r) => r.id === p.id)!;
  stored.claimReservationHash = "server-only-hash"; stored.claimReservationCodeHash = "code-hash"; stored.claimReservationUntil = new Date(Date.now() + 900000);
  applySnapshot(snapshot);
  assert.equal(getPatient(p.id)!.dependentHandoffAt, p.dependentHandoffAt);
  assert.equal(getPatient(p.id)!.guardianPatientId, "pat-1"); assert.equal(getPatient(p.id)!.isDependent, true);
  const collected = collectAll().patient!.find((r) => r.id === p.id)!;
  assert.equal("claimReservationHash" in collected, false); assert.equal("claimReservationUntil" in collected, false);
});
