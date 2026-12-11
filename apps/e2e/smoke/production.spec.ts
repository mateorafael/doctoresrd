/**
 * Read-only production smoke tests: home, search and doctor profiles load.
 */
import { expect, test, type Page } from "@playwright/test";

/**
 * READ-ONLY production smoke checks. Only GET requests and page views:
 * never log in, book, pay, review or report anything from here.
 */
const API = (process.env.SMOKE_API_URL || "https://api.doctoresrd.com").replace(/\/$/, "");
const WEB_ORIGIN = new URL(process.env.SMOKE_WEB_URL || "https://www.doctoresrd.com").origin;

type Doctor = { id: string; name?: string };

/** Public doctor list from the API. */
async function listDoctors(request: import("@playwright/test").APIRequestContext): Promise<Doctor[]> {
  const res = await request.get(`${API}/doctors`);
  expect(res.status(), "GET /doctors").toBe(200);
  const body = await res.json();
  return Array.isArray(body) ? body : body.doctors ?? body.items ?? [];
}

/**
 * Collect JavaScript errors from our own app: uncaught exceptions and console.error lines.
 * Failed third-party resources (maps, fonts, analytics) are ignored — they are not our bugs
 * and would make the check flaky. Cloudflare injects its analytics beacon and the
 * browser reports the block against our page URL, so match the beacon host in the text.
 */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    const src = msg.location()?.url ?? "";
    if (/cloudflareinsights\.com/i.test(text)) return;
    if (/Failed to load resource/i.test(text) && src && !src.startsWith(WEB_ORIGIN) && !src.startsWith(API)) return;
    if (/Failed to load resource/i.test(text) && !src) return;
    errors.push(`console.error: ${text}${src ? ` (${src})` : ""}`);
  });
  page.on("response", (res) => {
    // Our own API answering 5xx is always a failure.
    if (res.url().startsWith(API) && res.status() >= 500) errors.push(`API ${res.status()} ${res.url()}`);
  });
  return errors;
}

test("API /health responde ok", async ({ request }) => {
  // A new process answers 200 with ok:false until Postgres has loaded. That is a few
  // seconds, so wait instead of failing the scheduled check on a restart.
  const deadline = Date.now() + 30_000;
  let status = 0;
  let body: { ok?: boolean; version?: unknown } = {};
  let lastError = "";
  while (Date.now() <= deadline) {
    try {
      const res = await request.get(`${API}/health`);
      status = res.status();
      body = (await res.json()) as { ok?: boolean; version?: unknown };
      lastError = "";
      if (status === 200 && body.ok === true) break;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      status = 0;
      body = {};
    }
    if (Date.now() >= deadline) break;
    await new Promise((r) => setTimeout(r, 2_000));
  }
  expect(status, lastError || JSON.stringify(body)).toBe(200);
  expect(body.ok, JSON.stringify(body)).toBe(true);
  expect(typeof body.version).toBe("string");
  test.info().annotations.push({ type: "version", description: String(body.version) });
});

test("los errores de la API traen requestId", async ({ request }) => {
  const res = await request.get(`${API}/doctors/smoke-no-existe-${Date.now()}`);
  expect(res.status()).toBeGreaterThanOrEqual(400);
  expect(res.status()).toBeLessThan(500);
  const body = await res.json();
  expect(body.error?.code, JSON.stringify(body)).toBeTruthy();
  expect(typeof body.error?.requestId).toBe("string");
  expect(res.headers()["x-request-id"]).toBe(body.error.requestId);
});

/**
 * Zero public doctors is a valid state (e.g. right after launch, or while every
 * profile is pending exequátur review / hidden): the list must still answer 200 with
 * an array, and the doctor-dependent checks below are skipped instead of failing.
 * Set SMOKE_REQUIRE_DOCTORS=1 to make an empty list fail again.
 */
const REQUIRE_DOCTORS = process.env.SMOKE_REQUIRE_DOCTORS === "1";

test("la API lista médicos públicos (puede estar vacía)", async ({ request }) => {
  const doctors = await listDoctors(request);
  expect(Array.isArray(doctors)).toBe(true);
  test.info().annotations.push({ type: "public doctors", description: String(doctors.length) });
  if (REQUIRE_DOCTORS) expect(doctors.length).toBeGreaterThanOrEqual(1);
});

test("el inicio carga y la búsqueda responde, sin errores JS", async ({ page, request }) => {
  const count = (await listDoctors(request)).length;
  const errors = watchErrors(page);
  await page.goto("/");
  await expect(page.locator("form.filters")).toBeVisible();
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Resultados" })).toBeVisible();
  if (count > 0 || REQUIRE_DOCTORS) {
    await expect(page.locator(".doctor-card").first()).toBeVisible({ timeout: 20_000 });
    expect(await page.locator(".doctor-card").count()).toBeGreaterThanOrEqual(1);
  } else {
    // Empty directory: the results area renders (empty state), no cards, no crash.
    await page.waitForLoadState("networkidle");
    expect(await page.locator(".doctor-card").count()).toBe(0);
  }
  expect(errors).toEqual([]);
});

test("las páginas públicas cargan, sin errores JS", async ({ page }) => {
  const errors = watchErrors(page);
  for (const [path, heading] of [
    ["/login", /Iniciar sesión/i],
    ["/privacidad", /privacidad/i],
    ["/doctor", /./],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 }).first()).toContainText(heading);
  }
  expect(errors).toEqual([]);
});

test("un perfil público carga, sin errores JS", async ({ page, request }) => {
  const [doctor] = await listDoctors(request);
  test.skip(!doctor && !REQUIRE_DOCTORS, "no hay médicos públicos ahora mismo");
  expect(doctor, "no hay médicos públicos").toBeTruthy();
  const errors = watchErrors(page);
  await page.goto(`/doctors/${encodeURIComponent(doctor.id)}`);
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toBeVisible();
  if (doctor.name) await expect(heading).toContainText(doctor.name);
  await expect(page.getByText("Perfil no disponible")).toHaveCount(0);
  expect(errors).toEqual([]);
});
