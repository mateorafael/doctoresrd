import type { Page } from "@playwright/test";
import { DEMO_PASSWORD, DOCTORS } from "../support/env";
import { expect, loginDoctorUi, test } from "../support/fixtures";

/**
 * EMR phase 1: four login types (Paciente · Doctor · Farmacia · Laboratorio),
 * their sign-ups and logins, role-based menus, and Buscar Paciente + Historial.
 */
const NEW_PASSWORD = "Contraseña-Segura-2026";
const DEMO_PATIENT = { email: "paciente@example.com", name: "Juan Pérez", cedula: "001-1234567-8" };
const DEMO_PHARMACY = "farmacia@example.com";
const DEMO_LAB = "laboratorio@example.com";

function uniq(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

/** 11 random digits as ###-#######-# (never the demo ones). */
function randomCedula(): string {
  let d = "9";
  while (d.length < 11) d += Math.floor(Math.random() * 10);
  return `${d.slice(0, 3)}-${d.slice(3, 10)}-${d.slice(10)}`;
}

async function expectNav(page: Page, labels: string[]): Promise<void> {
  await expect(page.locator("#site-nav a")).toHaveText(labels);
}

async function pickRole(page: Page, role: "Paciente" | "Farmacia" | "Laboratorio"): Promise<void> {
  const cls = { Paciente: "patient", Farmacia: "pharmacy", Laboratorio: "lab" }[role];
  await page.goto("/login");
  await page.locator(`.role-card--${cls}`).click();
}

async function loginAccount(page: Page, role: "Paciente" | "Farmacia" | "Laboratorio", email: string, password = DEMO_PASSWORD) {
  await pickRole(page, role);
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña").fill(password);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
}

test.describe("Login: cuatro tipos de cuenta", () => {
  test("la página de login muestra Paciente, Doctor, Farmacia y Laboratorio; menú sin sesión", async ({ page }) => {
    await page.goto("/");
    await expectNav(page, ["Buscar Doctor", "Login"]);
    await page.locator("#site-nav").getByRole("link", { name: "Login" }).click();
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
  test("registro con correo y cédula, perfil privado y menú Buscar Doctor · Perfil", async ({ page }) => {
    const email = `pac-${uniq()}@example.com`;
    await pickRole(page, "Paciente");
    await page.getByRole("button", { name: "¿Nuevo? Regístrate" }).click();
    await expect(page.getByRole("heading", { name: "Crear cuenta de paciente" })).toBeVisible();
    await page.getByLabel("Nombre completo").fill("Paciente Prueba E2E");
    // Invalid cédula is refused before the request.
    await page.getByLabel("Cédula").fill("123-45");
    await page.getByLabel("Correo electrónico").fill(email);
    await page.getByLabel("Contraseña").fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Registrarse" }).click();
    await expect(page.getByRole("alert")).toContainText("11 dígitos");
    await page.getByLabel("Cédula").fill(randomCedula());
    await page.getByRole("button", { name: "Registrarse" }).click();

    await expect(page).toHaveURL(/\/paciente$/);
    await expect(page.getByRole("heading", { name: "Mi perfil" })).toBeVisible();
    await expect(page.getByText(email)).toBeVisible();
    await expect(page.getByRole("heading", { name: /Mi historial médico/ })).toBeVisible();
    await expectNav(page, ["Buscar Doctor", "Perfil"]);

    // Patients can't open Buscar Paciente.
    await page.goto("/buscar-paciente");
    await expect(page.getByText("Inicia sesión como doctor, farmacia o laboratorio")).toBeVisible();

    await page.goto("/paciente");
    await page.getByRole("button", { name: "Cerrar sesión" }).click();
    await expectNav(page, ["Buscar Doctor", "Login"]);
  });

  test("login de paciente (demo) y cambio de teléfono", async ({ page }) => {
    await loginAccount(page, "Paciente", DEMO_PATIENT.email);
    await expect(page).toHaveURL(/\/paciente$/);
    await expect(page.getByText(DEMO_PATIENT.cedula)).toBeVisible();
    await expectNav(page, ["Buscar Doctor", "Perfil"]);
    await page.getByLabel("Teléfono").fill("809-555-7777");
    await page.getByRole("button", { name: "Guardar teléfono" }).click();
    await expect(page.getByText("Teléfono guardado.")).toBeVisible();
  });
});

test.describe("Farmacia", () => {
  test("registro, plan RD$2,000/mes por sucursal, Buscar Paciente e Historial", async ({ page }) => {
    await pickRole(page, "Farmacia");
    await page.getByRole("button", { name: "¿Nuevo? Regístrate" }).click();
    await page.getByLabel("Nombre de la sucursal").fill("Farmacia E2E — Sucursal Norte");
    await page.getByLabel("Correo electrónico").fill(`farm-${uniq()}@example.com`);
    await page.getByLabel("Contraseña").fill(NEW_PASSWORD);
    await page.getByLabel("Dirección").fill("Av. Principal 123");
    await page.getByLabel("Teléfono").fill("809-555-1234");
    await page.getByRole("button", { name: "Registrarse" }).click();

    await expect(page).toHaveURL(/\/farmacia$/);
    await expect(page.getByRole("heading", { name: "Perfil de farmacia" })).toBeVisible();
    await expectNav(page, ["Buscar Doctor", "Buscar Paciente", "Perfil"]);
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
    await expectNav(page, ["Buscar Doctor", "Buscar Paciente", "Perfil"]);
  });
});

test.describe("Laboratorio", () => {
  test("registro y menú Buscar Doctor · Buscar Paciente · Perfil", async ({ page }) => {
    await pickRole(page, "Laboratorio");
    await page.getByRole("button", { name: "¿Nuevo? Regístrate" }).click();
    await expect(page.getByRole("heading", { name: "Registrar laboratorio (sucursal)" })).toBeVisible();
    await page.getByLabel("Nombre de la sucursal").fill("Laboratorio E2E");
    await page.getByLabel("Correo electrónico").fill(`lab-${uniq()}@example.com`);
    await page.getByLabel("Contraseña").fill(NEW_PASSWORD);
    await page.getByLabel("Dirección").fill("Calle 5");
    await page.getByLabel("Teléfono").fill("809-555-4321");
    await page.getByRole("button", { name: "Registrarse" }).click();
    await expect(page).toHaveURL(/\/laboratorio$/);
    await expect(page.getByRole("heading", { name: "Perfil de laboratorio" })).toBeVisible();
    await expectNav(page, ["Buscar Doctor", "Buscar Paciente", "Perfil"]);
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
  test("el login de doctor no cambia; menú Buscar Doctor · Buscar Paciente · Perfil", async ({ page }) => {
    await loginDoctorUi(page, DOCTORS.maria.email);
    await expectNav(page, ["Buscar Doctor", "Buscar Paciente", "Perfil"]);
    await page.locator("#site-nav").getByRole("link", { name: "Buscar Paciente" }).click();
    await page.getByLabel("Cédula").fill(DEMO_PATIENT.cedula);
    await page.getByRole("button", { name: "Buscar", exact: true }).click();
    await expect(page.getByRole("heading", { name: DEMO_PATIENT.name })).toBeVisible();
  });
});
