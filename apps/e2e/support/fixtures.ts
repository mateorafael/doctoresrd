/**
 * Shared Playwright fixtures and helpers (dates, admin token, doctor login).
 */
import { test as base, expect, type APIRequestContext, type Page } from "@playwright/test";
import { API_URL, DEMO_PASSWORD } from "./env";

/**
 * Shared fixtures for the flow tests.
 *
 * - Every request that is not to the local stack is aborted (no pravatar photos,
 *   Google Maps embeds, OpenStreetMap tiles or Nominatim calls from CI).
 * - Uncaught browser errors (window "pageerror") fail the test.
 * - `api`: a request context pointed at the local API for setup/assertions.
 */
type Fixtures = {
  api: APIRequestContext;
  pageErrors: string[];
};

const LOCAL = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//;

/** Test with the shared fixtures. */
export const test = base.extend<Fixtures>({
  context: async ({ context }, use) => {
    await context.route(
      (url) => !LOCAL.test(url.toString()) && /^https?:/.test(url.protocol),
      (route) => route.abort("blockedbyclient")
    );
    await use(context);
  },
  // auto: every test fails on an uncaught browser error, even if it never asks for `pageErrors`.
  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on("pageerror", (err) => errors.push(err.message));
      await use(errors);
      expect(errors, "uncaught errors in the browser").toEqual([]);
    },
    { auto: true },
  ],
  api: async ({ playwright }, use) => {
    const ctx = await playwright.request.newContext({ baseURL: API_URL });
    await use(ctx);
    await ctx.dispose();
  },
});

export { expect };

/* ------------------------------------------------------------------ */
/* Dominican time helpers (America/Santo_Domingo is UTC-4 all year).  */
/* ------------------------------------------------------------------ */

const DR_OFFSET_MS = 4 * 60 * 60 * 1000;

/** Two-digit padding. */
function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Today's Dominican calendar date as YYYY-MM-DD. */
function drToday(now = new Date()): string {
  return new Date(now.getTime() - DR_OFFSET_MS).toISOString().slice(0, 10);
}

/** Adds days to a YYYY-MM-DD date. */
export function addDays(dateKey: string, days: number): string {
  const d = new Date(`${dateKey}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Monday (YYYY-MM-DD) of next week, Dominican calendar — always in the future. */
export function nextWeekMonday(now = new Date()): string {
  const today = drToday(now);
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(today, ((8 - dow) % 7) || 7);
}

/** UTC instant of a Dominican wall-clock time ("2026-10-06", "14:30"). */
export function drIso(dateKey: string, hm: string): string {
  return new Date(`${dateKey}T${hm}:00.000-04:00`).toISOString();
}

/** Deterministic slot id used by the fake store. */
function slotId(locationId: string, dateKey: string, hm: string): string {
  return `slot-${locationId}-${drIso(dateKey, hm)}`;
}

/** Visible 12-hour label, tolerant of the (narrow) no-break spaces Intl uses. */
export function timeLabel(hm: string): RegExp {
  const [h, m] = hm.split(":").map(Number);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const ap = h < 12 ? "a" : "p";
  return new RegExp(`${h12}:${pad(m)}\\s?${ap}\\.\\s?m\\.`);
}

/* ------------------------------------------------------------------ */
/* API helpers (setup only — the UI is what the tests check).          */
/* ------------------------------------------------------------------ */

export async function doctorToken(api: APIRequestContext, email: string): Promise<string> {
  const res = await api.post("/auth/doctor/login", { data: { email, password: DEMO_PASSWORD } });
  expect(res.ok(), `login ${email}`).toBeTruthy();
  return (await res.json()).token as string;
}

/** Admin token through the API. */
export async function adminToken(api: APIRequestContext, username: string, password: string): Promise<string> {
  const res = await api.post("/auth/admin/login", { data: { username, password } });
  expect(res.ok(), "admin login").toBeTruthy();
  return (await res.json()).token as string;
}

let cedulaSeq = 0;
/** A fresh, well-formed Dominican cédula (11 digits) — bookings now require one. */
export function uniqueCedula(): string {
  const base = (Date.now() % 1e8) * 10 + (++cedulaSeq % 10);
  return `9${String(base).padStart(10, "0").slice(-10)}`;
}

/** Book an open slot as a guest patient through the public API; returns the booking. */
export async function bookSlot(
  api: APIRequestContext,
  input: { doctorId: string; locationId: string; date: string; hm: string; patientName: string }
): Promise<{ id: string; start: string }> {
  const res = await api.post("/bookings", {
    data: {
      doctorId: input.doctorId,
      slotId: slotId(input.locationId, input.date, input.hm),
      patientName: input.patientName,
      phone: "8095550100",
      email: "paciente.e2e@example.com",
      cedula: uniqueCedula(),
    },
  });
  const body = await res.json();
  expect(res.status(), `booking ${input.date} ${input.hm}: ${JSON.stringify(body)}`).toBe(201);
  return body;
}

/** Open slots (public) for a doctor/location in a Dominican date range [from, to). */
export async function openSlots(
  api: APIRequestContext,
  doctorId: string,
  locationId: string,
  fromDate: string,
  toDate: string
): Promise<{ id: string; start: string }[]> {
  const res = await api.get(`/doctors/${doctorId}/slots`, {
    params: { locationId, from: drIso(fromDate, "00:00"), to: drIso(toDate, "00:00") },
  });
  expect(res.ok()).toBeTruthy();
  return res.json();
}

/* ------------------------------------------------------------------ */
/* UI helpers                                                          */
/* ------------------------------------------------------------------ */

/** Log in through the shared portal form at /doctor (doctors and admin). */
export async function loginUi(page: Page, user: string, password = DEMO_PASSWORD): Promise<void> {
  await page.goto("/doctor");
  await page.getByLabel("Correo electrónico").fill(user);
  await page.getByLabel("Contraseña").fill(password);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
}

/** Logs a doctor in through the UI. */
export async function loginDoctorUi(page: Page, email: string): Promise<void> {
  await loginUi(page, email);
  await expect(page.getByRole("heading", { name: "Mis citas" })).toBeVisible();
}
