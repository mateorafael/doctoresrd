import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach } from "node:test";
import type { Server } from "node:http";
import express from "express";
import {
  addDaysToDateKey,
  drTodayKey,
  drWallClockToIso,
  drWeekStartMonday,
  drDayStart,
  scheduleBlockCovers,
  scheduleBlockIntervals,
  validateScheduleBlockInput,
  type Booking,
} from "@doctoresrd/shared";
import { bookings } from "../data/fake";
import {
  ensureSlotsForQuery,
  fakeBookingStore,
  setWeekAvailability,
  upsertSlots,
} from "../data/slotStore";
import { resetScheduleBlocksForTests, scheduleBlocks } from "../data/blockStore";
import { createBooking } from "../services/bookingService";
import { findBlockConflicts, todayInDr, upcomingBlocks } from "../services/scheduleBlocks";
import { signToken } from "../middleware/auth";
import { scheduleBlocksRouter } from "../routes/scheduleBlocks";
import { resetMailHttpClient, setMailHttpClient } from "../services/mail";

const DAY = 24 * 60 * 60 * 1000;

/** YYYY-MM-DD, `n` days from today in the Dominican Republic (like the week grid). */
function dayKey(n: number): string {
  return addDaysToDateKey(drTodayKey(), n);
}

/** Instant of a Dominican wall-clock time (a week-grid cell): 09:00 → 13:00Z. */
function iso(date: string, hm: string): string {
  return drWallClockToIso(date, hm);
}

let slotCounter = 0;
/** Open 30-minute slot for a doctor/location at date + HH:mm. */
function openSlot(date: string, hm: string, locationId = "loc-1", doctorId = "doc-1"): string {
  slotCounter += 1;
  const start = iso(date, hm);
  const end = new Date(new Date(start).getTime() + 30 * 60 * 1000).toISOString();
  const id = `slot-block-test-${slotCounter}-${locationId}-${start}`;
  upsertSlots([{ id, doctorId, locationId, start, end, status: "open" }]);
  return id;
}

function book(slotId: string, name = "Ana Paciente"): Booking {
  const r = createBooking(fakeBookingStore, {
    doctorId: "doc-1",
    slotId,
    patientName: name,
    phone: "809-555-1234",
    email: "ana.paciente@example.com",
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  if (!r.ok) throw new Error("booking failed");
  return r.booking;
}

async function publicIds(date: string, locationId?: string): Promise<string[]> {
  const slots = await ensureSlotsForQuery(
    "doc-1",
    locationId,
    iso(date, "00:00"),
    new Date(new Date(iso(date, "00:00")).getTime() + DAY).toISOString()
  );
  return slots.map((s) => s.id);
}

function tokenFor(doctorId: string): string {
  return signToken({ sub: doctorId, role: "doctor", email: `${doctorId}@example.com` });
}

type Call = (
  method: string,
  path: string,
  body?: unknown,
  doctorId?: string | null
) => Promise<{ status: number; json: any }>;

async function withApp(run: (call: Call) => Promise<void>): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use("/doctors", scheduleBlocksRouter);
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  const base = `http://127.0.0.1:${addr.port}`;
  const call: Call = async (method, path, body, doctorId = "doc-1") => {
    const res = await fetch(`${base}/doctors${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(doctorId ? { Authorization: `Bearer ${tokenFor(doctorId)}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() };
  };
  try {
    await run(call);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("schedule block rules (shared)", () => {
  it("validates dates, times, order and location", () => {
    const locs = { locationIds: ["loc-1", "loc-2"], today: "2026-10-01" };
    const ok = validateScheduleBlockInput(
      { startDate: "2026-10-05", endDate: "2026-10-09", allDay: true, note: "  Vacaciones " },
      locs
    );
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.value.locationId, null);
      assert.equal(ok.value.note, "Vacaciones");
      assert.equal(ok.value.startTime, null);
    }
    const single = validateScheduleBlockInput({ startDate: "2026-10-05" }, locs);
    assert.ok(single.ok && single.value.endDate === "2026-10-05" && single.value.allDay);

    const bad = (body: Record<string, unknown>) => {
      const r = validateScheduleBlockInput(body, locs);
      return r.ok ? "ok" : r.code;
    };
    assert.equal(bad({ startDate: "2026-02-30" }), "BLOCK_INVALID_DATE");
    assert.equal(bad({ startDate: "2026-10-09", endDate: "2026-10-05" }), "BLOCK_DATE_ORDER");
    assert.equal(bad({ startDate: "2026-09-20", endDate: "2026-09-25" }), "BLOCK_IN_PAST");
    assert.equal(bad({ startDate: "2026-10-05", endDate: "2027-12-01" }), "BLOCK_RANGE_TOO_LONG");
    assert.equal(
      bad({ startDate: "2026-10-05", allDay: false, startTime: "9:00", endTime: "12:00" }),
      "BLOCK_INVALID_TIME"
    );
    assert.equal(
      bad({ startDate: "2026-10-05", allDay: false, startTime: "12:00", endTime: "09:00" }),
      "BLOCK_TIME_ORDER"
    );
    assert.equal(bad({ startDate: "2026-10-05", locationId: "loc-9" }), "LOCATION_NOT_FOUND");
    assert.equal(bad({ startDate: "2026-10-05", locationId: "all" }), "ok");
  });

  it("expands hour ranges on every day and detects overlap", () => {
    const block = {
      locationId: "loc-1",
      startDate: "2026-10-05",
      endDate: "2026-10-07",
      allDay: false,
      startTime: "09:00",
      endTime: "12:00",
    };
    assert.equal(scheduleBlockIntervals(block).length, 3);
    // 9:00–12:00 Dominican time (UTC-4) = 13:00Z–16:00Z.
    assert.deepEqual(scheduleBlockIntervals(block)[0], [
      Date.parse("2026-10-05T13:00:00.000Z"),
      Date.parse("2026-10-05T16:00:00.000Z"),
    ]);
    const at = (date: string, hm: string, locationId = "loc-1") => ({
      locationId,
      start: iso(date, hm),
      end: new Date(new Date(iso(date, hm)).getTime() + 30 * 60_000).toISOString(),
    });
    assert.equal(scheduleBlockCovers(block, at("2026-10-06", "09:00")), true);
    assert.equal(scheduleBlockCovers(block, at("2026-10-06", "11:30")), true);
    assert.equal(scheduleBlockCovers(block, at("2026-10-06", "12:00")), false, "end is exclusive");
    assert.equal(scheduleBlockCovers(block, at("2026-10-06", "08:30")), false);
    assert.equal(scheduleBlockCovers(block, at("2026-10-08", "10:00")), false, "after range");
    assert.equal(scheduleBlockCovers(block, at("2026-10-06", "10:00", "loc-2")), false, "other location");
    assert.equal(
      scheduleBlockCovers({ ...block, locationId: null }, at("2026-10-06", "10:00", "loc-2")),
      true,
      "null location = all locations"
    );
    const allDay = { ...block, allDay: true, startTime: null, endTime: null };
    assert.equal(scheduleBlockCovers(allDay, at("2026-10-07", "23:30")), true);
    assert.equal(scheduleBlockCovers(allDay, at("2026-10-08", "00:00")), false);
  });

  it("todayInDr uses Santo Domingo (UTC-4)", () => {
    assert.equal(todayInDr(new Date("2026-10-06T02:00:00.000Z")), "2026-10-05");
    assert.equal(todayInDr(new Date("2026-10-06T05:00:00.000Z")), "2026-10-06");
  });

  it("upcomingBlocks drops finished blocks", () => {
    const base = { doctorId: "doc-1", allDay: true, createdAt: "", locationId: null };
    const list = upcomingBlocks(
      [
        { ...base, id: "a", startDate: "2026-10-01", endDate: "2026-10-02" },
        { ...base, id: "b", startDate: "2026-10-10", endDate: "2026-10-12" },
      ],
      new Date("2026-10-05T12:00:00.000Z")
    );
    assert.deepEqual(list.map((b) => b.id), ["b"]);
  });
});

describe("doctor blocks time", () => {
  beforeEach(() => {
    resetScheduleBlocksForTests();
    delete process.env.RESEND_API_KEY;
    delete process.env.MAIL_FROM;
    resetMailHttpClient();
  });
  afterEach(() => {
    resetScheduleBlocksForTests();
    delete process.env.RESEND_API_KEY;
    delete process.env.MAIL_FROM;
    resetMailHttpClient();
  });

  it("blocked slots are hidden from the public slot API and cannot be booked", async () => {
    const date = dayKey(40);
    const inside = openSlot(date, "10:00");
    const outside = openSlot(date, "14:00");
    const otherLoc = openSlot(date, "10:00", "loc-2");
    assert.ok((await publicIds(date)).includes(inside));

    await withApp(async (call) => {
      const { status, json } = await call("POST", "/me/blocks", {
        startDate: date,
        endDate: date,
        allDay: false,
        startTime: "09:00",
        endTime: "12:00",
        locationId: "loc-1",
        note: "Congreso",
      });
      assert.equal(status, 201, JSON.stringify(json));
      assert.equal(json.block.note, "Congreso");
      assert.deepEqual(json.kept, []);
    });

    const ids = await publicIds(date);
    assert.ok(!ids.includes(inside), "slot inside block must be hidden");
    assert.ok(ids.includes(outside), "slot outside the hours stays public");
    assert.ok(ids.includes(otherLoc), "block for loc-1 does not affect loc-2");

    const r = createBooking(fakeBookingStore, {
      doctorId: "doc-1",
      slotId: inside,
      patientName: "X",
      phone: "1",
      email: "x@example.com",
    });
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.code, "SLOT_BLOCKED");
      assert.equal(r.status, 409);
    }
  });

  it("all-locations, multi-day block hides every location on every day", async () => {
    const d1 = dayKey(50);
    const d3 = dayKey(52);
    const a = openSlot(d1, "08:00", "loc-1");
    const b = openSlot(d3, "17:30", "loc-2");
    await withApp(async (call) => {
      const { status } = await call("POST", "/me/blocks", {
        startDate: d1,
        endDate: d3,
        allDay: true,
        note: "Vacaciones",
      });
      assert.equal(status, 201);
    });
    assert.ok(!(await publicIds(d1)).includes(a));
    assert.ok(!(await publicIds(d3)).includes(b));
  });

  it("unblocking restores the slots for patients", async () => {
    const date = dayKey(60);
    const slot = openSlot(date, "09:30");
    let blockId = "";
    await withApp(async (call) => {
      const created = await call("POST", "/me/blocks", { startDate: date, allDay: true });
      assert.equal(created.status, 201);
      blockId = created.json.block.id;

      const list = await call("GET", "/me/blocks");
      assert.equal(list.status, 200);
      assert.ok(list.json.some((b: { id: string }) => b.id === blockId));
    });
    assert.ok(!(await publicIds(date)).includes(slot));

    await withApp(async (call) => {
      const other = await call("DELETE", `/me/blocks/${blockId}`, undefined, "doc-2");
      assert.equal(other.status, 404, "another doctor cannot remove it");
      const del = await call("DELETE", `/me/blocks/${blockId}`);
      assert.equal(del.status, 200);
      assert.equal((await call("DELETE", `/me/blocks/${blockId}`)).status, 404);
    });
    assert.ok((await publicIds(date)).includes(slot), "slot is public again");
    const booked = book(slot);
    assert.equal(booked.status, "confirmed");
  });

  it("the week grid cannot open new slots inside a block", async () => {
    const date = dayKey(70);
    await withApp(async (call) => {
      const { status } = await call("POST", "/me/blocks", {
        startDate: date,
        allDay: false,
        startTime: "13:00",
        endTime: "15:00",
      });
      assert.equal(status, 201);
    });
    const monday = drWeekStartMonday(date);
    const weekStart = drDayStart(monday);
    const weekEnd = drDayStart(addDaysToDateKey(monday, 7));
    const result = setWeekAvailability({
      doctorId: "doc-1",
      locationId: "loc-1",
      weekStart,
      weekEnd,
      enabledStarts: [iso(date, "12:30"), iso(date, "13:00"), iso(date, "14:30")],
    });
    assert.equal(result.created, 1);
    assert.equal(result.skippedBlocked, 2);
  });

  it("rejects past dates, bad input and requires auth", async () => {
    await withApp(async (call) => {
      const past = await call("POST", "/me/blocks", { startDate: dayKey(-5), allDay: true });
      assert.equal(past.status, 400);
      assert.equal(past.json.code, "BLOCK_IN_PAST");
      const loc = await call("POST", "/me/blocks", { startDate: dayKey(5), locationId: "loc-3" });
      assert.equal(loc.status, 404, "loc-3 belongs to doc-2");
      const noAuth = await call("POST", "/me/blocks", { startDate: dayKey(5) }, null);
      assert.equal(noAuth.status, 401);
    });
    assert.equal(scheduleBlocks.length, 0);
  });
});

describe("bookings inside a new block (conflicts)", () => {
  beforeEach(() => {
    resetScheduleBlocksForTests();
    delete process.env.RESEND_API_KEY;
    delete process.env.MAIL_FROM;
    resetMailHttpClient();
  });
  afterEach(() => {
    resetScheduleBlocksForTests();
    delete process.env.RESEND_API_KEY;
    delete process.env.MAIL_FROM;
    resetMailHttpClient();
  });

  it("lists conflicting bookings (preview + 409) without saving", async () => {
    const date = dayKey(80);
    const b1 = book(openSlot(date, "10:00"), "Uno");
    const b2 = book(openSlot(date, "11:30"), "Dos");
    const outside = book(openSlot(date, "16:00"), "Fuera");
    const otherLoc = book(openSlot(date, "10:30", "loc-2"), "Otra sede");
    const req = {
      startDate: date,
      endDate: date,
      allDay: false,
      startTime: "09:00",
      endTime: "12:00",
      locationId: "loc-1",
    };
    await withApp(async (call) => {
      const preview = await call("POST", "/me/blocks/preview", req);
      assert.equal(preview.status, 200);
      assert.deepEqual(
        preview.json.conflicts.map((b: Booking) => b.id),
        [b1.id, b2.id]
      );
      const refused = await call("POST", "/me/blocks", req);
      assert.equal(refused.status, 409);
      assert.equal(refused.json.code, "BLOCK_HAS_CONFLICTS");
      assert.equal(refused.json.conflicts.length, 2);
    });
    assert.equal(scheduleBlocks.length, 0, "nothing saved until the doctor decides");
    assert.ok(![b1, b2].some((b) => bookings.find((x) => x.id === b.id)?.status !== "confirmed"));
    assert.equal(bookings.find((x) => x.id === outside.id)?.status, "confirmed");
    assert.equal(bookings.find((x) => x.id === otherLoc.id)?.status, "confirmed");

    // Cancelled / past bookings are not conflicts.
    const conflicts = findBlockConflicts(
      { ...req, doctorId: "doc-1" },
      [
        { ...b1, status: "cancelled" },
        { ...b2, start: "2020-01-01T10:00:00.000Z", end: "2020-01-01T10:30:00.000Z" },
      ]
    );
    assert.equal(conflicts.length, 0);
  });

  it("keep: block is saved and bookings stay confirmed", async () => {
    const date = dayKey(90);
    const b = book(openSlot(date, "10:00"));
    await withApp(async (call) => {
      const { status, json } = await call("POST", "/me/blocks", {
        startDate: date,
        allDay: true,
        acknowledgeConflicts: true,
        cancelBookingIds: [],
      });
      assert.equal(status, 201);
      assert.deepEqual(json.kept.map((x: Booking) => x.id), [b.id]);
      assert.equal(json.cancelled.length, 0);
      assert.deepEqual(json.block.bookingsInside.map((x: Booking) => x.id), [b.id]);
    });
    assert.equal(bookings.find((x) => x.id === b.id)?.status, "confirmed");
  });

  it("cancel: selected bookings go through the cancel flow and email the patient", async () => {
    const date = dayKey(100);
    const cancelMe = book(openSlot(date, "10:00"), "Cancelar");
    const keepMe = book(openSlot(date, "11:00"), "Mantener");
    process.env.RESEND_API_KEY = "re_test_key";
    process.env.MAIL_FROM = "DoctoresRD <citas@doctoresrd.com>";
    const sent: string[] = [];
    setMailHttpClient({
      fetch: (async (_url: string | URL | Request, init?: RequestInit) => {
        sent.push(String(init?.body ?? ""));
        return new Response(JSON.stringify({ id: "email-1" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }) as typeof fetch,
    });

    await withApp(async (call) => {
      const { status, json } = await call("POST", "/me/blocks", {
        startDate: date,
        allDay: true,
        note: "Vacaciones",
        acknowledgeConflicts: true,
        cancelBookingIds: [cancelMe.id, "not-a-conflict"],
        cancellationReason: "Estaré de vacaciones.",
      });
      assert.equal(status, 201, JSON.stringify(json));
      assert.equal(json.cancelled.length, 1);
      assert.equal(json.cancelled[0].booking.id, cancelMe.id);
      assert.equal(json.cancelled[0].booking.status, "cancelled");
      assert.equal(json.cancelled[0].booking.cancellationReason, "Estaré de vacaciones.");
      assert.equal(json.cancelled[0].emailSent, true);
      assert.deepEqual(json.kept.map((x: Booking) => x.id), [keepMe.id]);
    });
    assert.equal(sent.length, 1);
    assert.match(sent[0]!, /ana\.paciente@example\.com/);
    assert.match(sent[0]!, /Estar/);
    assert.equal(bookings.find((x) => x.id === cancelMe.id)?.status, "cancelled");
    assert.equal(bookings.find((x) => x.id === keepMe.id)?.status, "confirmed");
    // Freed slot stays hidden while blocked.
    assert.ok(!(await publicIds(date)).includes(cancelMe.slotId));
  });

  it("reports emailSent:false when mail is not configured (cancel still succeeds)", async () => {
    const date = dayKey(110);
    const b = book(openSlot(date, "09:00"));
    await withApp(async (call) => {
      const { status, json } = await call("POST", "/me/blocks", {
        startDate: date,
        allDay: true,
        acknowledgeConflicts: true,
        cancelBookingIds: [b.id],
      });
      assert.equal(status, 201);
      assert.equal(json.cancelled[0].emailSent, false);
      assert.equal(json.cancelled[0].emailError, "not_configured");
    });
    assert.equal(bookings.find((x) => x.id === b.id)?.status, "cancelled");
  });
});
