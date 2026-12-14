/**
 * E2E: patient, pharmacy and laboratory accounts.
 */
import type { Page } from "@playwright/test";
import type { APIRequestContext } from "@playwright/test";
import { ADMIN_PASSWORD, ADMIN_USER, DEMO_PASSWORD, DOCTORS } from "../support/env";
import { adminToken, expect, loginDoctorUi, test } from "../support/fixtures";

/**
 * EMR phase 1: four login types (Paciente · Doctor · Farmacia · Laboratorio),
 * their sign-ups and logins, role-based menus, and Buscar Paciente + Historial.
 */
const NEW_PASSWORD = "Contraseña-Segura-2026";
const DEMO_PATIENT = { email: "paciente@example.com", name: "Juan Pérez", cedula: "001-1234567-8" };
const DEMO_PHARMACY = "farmacia@example.com";
const DEMO_LAB = "laboratorio@example.com";

/** Unique suffix for test data. */
function uniq(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

/** 11 random digits as ###-#######-# (never the demo ones). */
function randomCedula(): string {
  let d = "9";
  while (d.length < 11) d += Math.floor(Math.random() * 10);
  return `${d.slice(0, 3)}-${d.slice(3, 10)}-${d.slice(10)}`;
}

/** Phase 3: an admin approves the (pending) facility registered with this email. */
async function approveFacility(api: APIRequestContext, email: string): Promise<void> {
  const token = await adminToken(api, ADMIN_USER, ADMIN_PASSWORD);
  const list = await api.get("/admin/facilities?status=pending", { headers: { Authorization: `Bearer ${token}` } });
  expect(list.ok()).toBeTruthy();
  const row = ((await list.json()) as Array<{ id: string; email: string }>).find((f) => f.email === email);
  expect(row, `pending facility ${email}`).toBeTruthy();
  const res = await api.patch(`/admin/facilities/${row!.id}/verification`, {
    headers: { Authorization: `Bearer ${token}` },
    // Phase 4: approval sets the habilitación expiry (1 year ahead).
    data: { action: "approve", licenseVerifiedUntil: new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10) },
  });
  expect(res.ok()).toBeTruthy();
}

/** Checks the nav labels. */
async function expectNav(page: Page, labels: string[]): Promise<void> {
  await expect(page.locator("#site-nav a")).toHaveText(labels);
}

/** Picks the role on the login page. */
async function pickRole(page: Page, role: "Paciente" | "Farmacia" | "Laboratorio"): Promise<void> {
  const cls = { Paciente: "patient", Farmacia: "pharmacy", Laboratorio: "lab" }[role];
  await page.goto("/login");
  await page.locator(`.role-card--${cls}`).click();
}

/** Logs in as a patient, pharmacy or laboratory. */
async function loginAccount(page: Page, role: "Paciente" | "Farmacia" | "Laboratorio", email: string, password = DEMO_PASSWORD) {
  await pickRole(page, role);
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña").fill(password);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
}

test.describe("Login: cuatro tipos de cuenta", () => {
  test("la página de login muestra Paciente, Doctor, Farmacia y Laboratorio; menú sin sesión", async ({ page }) => {
    await page.goto("/");
    await expectNav(page, ["Buscar Médico", "Iniciar sesión"]);
    await page.locator("#site-nav").getByRole("link", { name: "Iniciar sesión" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
    for (const name of ["Paciente", "Farmacia", "Laboratorio"]) {
      await expect(page.locator(".role-card", { hasText: name }).first()).toBeVisible();
    }
    // Doctor keeps its existing portal (with the hidden admin login).
    await page.locator(".role-card--doctor").click();
    await expect(page).toHaveURL(/\/doctor$/);
  });
});

test.describe("Paciente", () => {
  test("registro con correo y cédula, perfil privado y menú Buscar Médico · Perfil", async ({ page }) => {
    const email = `pac-${uniq()}@example.com`;
    await pickRole(page, "Paciente");
    await page.getByRole("button", { name: "¿Nuevo? Regístrate" }).click();
    await expect(page.getByRole("heading", { name: "Crear cuenta de paciente" })).toBeVisible();
    await page.getByLabel("Nombre completo").fill("Paciente Prueba E2E");
    // Invalid cédula is refused before the request.
    await page.getByLabel("Cédula").fill("123-45");
    await page.getByLabel("Correo electrónico").fill(email);
    await page.getByLabel("Contraseña").fill(NEW_PASSWORD);
    await page.getByTestId("terms-checkbox").getByRole("checkbox").check();
    await page.getByRole("button", { name: "Registrarse" }).click();
    await expect(page.getByRole("alert")).toContainText("11 dígitos");
    await page.getByLabel("Cédula").fill(randomCedula());
    await page.getByRole("button", { name: "Registrarse" }).click();

    await expect(page).toHaveURL(/\/paciente$/);
    await expect(page.getByRole("heading", { name: "Mi perfil" })).toBeVisible();
    await expect(page.getByText(email)).toBeVisible();
    await expect(page.getByRole("heading", { name: /Mi historial médico/ })).toBeVisible();
    await expectNav(page, ["Buscar Médico", "Perfil"]);

    // Patients can't open Buscar Paciente.
    await page.goto("/buscar-paciente");
    await expect(page.getByText("Inicia sesión como doctor, farmacia o laboratorio")).toBeVisible();

    await page.goto("/paciente");
    // The terms gate (re-acceptance overlay) can flash its own "Cerrar sesión" while the account loads.
    await page.getByRole("button", { name: "Cerrar sesión" }).first().click();
    await expectNav(page, ["Buscar Médico", "Iniciar sesión"]);
  });

  test("login de paciente (demo) y cambio de teléfono", async ({ page }) => {
    await loginAccount(page, "Paciente", DEMO_PATIENT.email);
    await expect(page).toHaveURL(/\/paciente$/);
    await expect(page.getByText(DEMO_PATIENT.cedula)).toBeVisible();
    await expectNav(page, ["Buscar Médico", "Perfil"]);
    await page.getByLabel("Teléfono").fill("809-555-7777");
    await page.getByRole("button", { name: "Guardar teléfono" }).click();
    await expect(page.getByText("Teléfono guardado.")).toBeVisible();
  });
});

test.describe("Farmacia", () => {
  test("registro, plan RD$2,000/mes por sucursal, verificación, Buscar Paciente e Historial", async ({ page, api }) => {
    const email = `farm-${uniq()}@example.com`;
    await pickRole(page, "Farmacia");
    await page.getByRole("button", { name: "¿Nuevo? Regístrate" }).click();
    await page.getByLabel("Nombre de la sucursal").fill("Farmacia E2E — Sucursal Norte");
    await page.getByLabel("Correo electrónico").fill(email);
    await page.getByLabel("Contraseña").fill(NEW_PASSWORD);
    await page.getByLabel("Dirección").fill("Av. Principal 123");
    await page.getByLabel("Teléfono").fill("809-555-1234");
    // Phase 3: RNC and habilitación MISPAS are required (format checked before sending).
    await page.getByLabel("RNC").fill("1-01-123");
    await page.getByLabel("Habilitación de Salud Pública (MISPAS)").fill("HAB-E2E-1");
    await page.getByTestId("terms-checkbox").getByRole("checkbox").check();
    await page.getByRole("button", { name: "Registrarse" }).click();
    await expect(page.getByRole("alert")).toContainText("9 dígitos");
    await page.getByLabel("RNC").fill("1-01-12345-6");
    await page.getByRole("button", { name: "Registrarse" }).click();

    await expect(page).toHaveURL(/\/farmacia$/);
    await expect(page.getByRole("heading", { name: "Perfil de farmacia" })).toBeVisible();
    await expectNav(page, ["Buscar Médico", "Buscar Paciente", "Perfil"]);
    await expect(page.getByText("Sin plan")).toBeVisible();
    await expect(page.getByText("RD$2,000 al mes por sucursal")).toBeVisible();

    // Without a plan, Buscar Paciente is refused.
    await page.locator("#site-nav").getByRole("link", { name: "Buscar Paciente" }).click();
    await page.getByLabel("Cédula").fill(DEMO_PATIENT.cedula);
    await page.getByRole("button", { name: "Buscar", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("plan activo");

    // Activate (fake billing) and search again.
    await page.locator("#site-nav").getByRole("link", { name: "Perfil" }).click();
    await page.getByRole("button", { name: "Activar plan" }).click();
    await expect(page.locator(".emr-status--active")).toHaveText("Activa");
    await expect(page.locator(".emr-status--pending")).toHaveText("En verificación");

    // Paying is not enough: refused until an admin verifies the RNC.
    await page.locator("#site-nav").getByRole("link", { name: "Buscar Paciente" }).click();
    await page.getByLabel("Cédula").fill(DEMO_PATIENT.cedula);
    await page.getByRole("button", { name: "Buscar", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("verificación");
    await approveFacility(api, email);

    await page.locator("#site-nav").getByRole("link", { name: "Buscar Paciente" }).click();
    await page.getByLabel("Cédula").fill(DEMO_PATIENT.cedula);
    await page.getByRole("button", { name: "Buscar", exact: true }).click();
    await expect(page.getByRole("heading", { name: DEMO_PATIENT.name })).toBeVisible();
    // Phase 2: the expediente opens (pharmacy: prescriptions only).
    await expect(page.getByText(/solo ves las recetas/)).toBeVisible();

    await page.getByRole("tab", { name: "Historial" }).click();
    const item = page.locator(".emr-history li", { hasText: DEMO_PATIENT.name });
    await expect(item).toBeVisible();
    await expect(item).toContainText("***-****567-8");
    await item.getByRole("button", { name: "Abrir" }).click();
    await expect(page.getByRole("heading", { name: DEMO_PATIENT.name })).toBeVisible();
  });

  test("login de farmacia (demo)", async ({ page }) => {
    await loginAccount(page, "Farmacia", DEMO_PHARMACY);
    await expect(page).toHaveURL(/\/farmacia$/);
    await expect(page.locator(".emr-status--active")).toHaveText("Activa");
    await expectNav(page, ["Buscar Médico", "Buscar Paciente", "Perfil"]);
  });
});

test.describe("Laboratorio", () => {
  test("registro y menú Buscar Médico · Buscar Paciente · Perfil", async ({ page }) => {
    await pickRole(page, "Laboratorio");
    await page.getByRole("button", { name: "¿Nuevo? Regístrate" }).click();
    await expect(page.getByRole("heading", { name: "Registrar laboratorio (sucursal)" })).toBeVisible();
    await page.getByLabel("Nombre de la sucursal").fill("Laboratorio E2E");
    await page.getByLabel("Correo electrónico").fill(`lab-${uniq()}@example.com`);
    await page.getByLabel("Contraseña").fill(NEW_PASSWORD);
    await page.getByLabel("Dirección").fill("Calle 5");
    await page.getByLabel("Teléfono").fill("809-555-4321");
    // Sole proprietor: cédula as RNC. Habilitación missing → refused before sending.
    await page.getByLabel("RNC").fill("001-1234567-8");
    await page.getByTestId("terms-checkbox").getByRole("checkbox").check();
    await page.getByRole("button", { name: "Registrarse" }).click();
    // The browser blocks the submit: the habilitación field is required.
    await expect(page).toHaveURL(/tipo=laboratorio/);
    expect(await page.getByLabel("Habilitación de Salud Pública (MISPAS)").evaluate((el) => (el as HTMLInputElement).validity.valueMissing)).toBe(true);
    await page.getByLabel("Habilitación de Salud Pública (MISPAS)").fill("LAB-E2E-1");
    await page.getByLabel("Registro Mercantil (opcional)").fill("55555SD");
    await page.getByRole("button", { name: "Registrarse" }).click();
    await expect(page).toHaveURL(/\/laboratorio$/);
    await expect(page.getByRole("heading", { name: "Perfil de laboratorio" })).toBeVisible();
    await expect(page.locator(".emr-status--pending")).toHaveText("En verificación");
    await expect(page.getByText("001-1234567-8")).toBeVisible();
    await expectNav(page, ["Buscar Médico", "Buscar Paciente", "Perfil"]);
  });

  test("login de laboratorio (demo) y búsqueda por cédula", async ({ page }) => {
    await loginAccount(page, "Laboratorio", DEMO_LAB);
    await expect(page).toHaveURL(/\/laboratorio$/);
    await page.locator("#site-nav").getByRole("link", { name: "Buscar Paciente" }).click();
    await page.getByLabel("Cédula").fill("00112345678");
    await page.getByRole("button", { name: "Buscar", exact: true }).click();
    await expect(page.getByRole("heading", { name: DEMO_PATIENT.name })).toBeVisible();
  });
});

test.describe("Doctor", () => {
  test("el login de doctor no cambia; menú Buscar Médico · Buscar Paciente · Perfil", async ({ page }) => {
    await loginDoctorUi(page, DOCTORS.maria.email);
    await expectNav(page, ["Buscar Médico", "Buscar Paciente", "Perfil"]);
    await page.locator("#site-nav").getByRole("link", { name: "Buscar Paciente" }).click();
    await page.getByLabel("Cédula").fill(DEMO_PATIENT.cedula);
    await page.getByRole("button", { name: "Buscar", exact: true }).click();
    await expect(page.getByRole("heading", { name: DEMO_PATIENT.name })).toBeVisible();
  });
});
