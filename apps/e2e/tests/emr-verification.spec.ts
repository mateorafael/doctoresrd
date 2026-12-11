/**
 * E2E: unverified doctors and doctors without exequátur can't search patients.
 */
import type { Page } from "@playwright/test";
import { ADMIN_PASSWORD, ADMIN_USER } from "../support/env";
import { expect, loginUi, test } from "../support/fixtures";

/**
 * EMR phase 3: a new pharmacy registers with RNC + habilitación MISPAS, stays
 * unverified (no patient search) until the admin reviews it in the hidden admin
 * area (Farmacias y laboratorios: RNC, Registro Mercantil, habilitación, DGII
 * link), is rejected with a reason, fixes its details (back to review) and is
 * approved — then Buscar Paciente works.
 */
const PASSWORD = "Contraseña-Segura-2026";
const CEDULA = "001-1234567-8";

/** Unique suffix for test data. */
function uniq(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

/** Runs a patient search. */
async function search(page: Page): Promise<void> {
  await page.locator("#site-nav").getByRole("link", { name: "Buscar Paciente" }).click();
  await page.getByLabel("Cédula").fill(CEDULA);
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
}

test("verificación de farmacia: pendiente → rechazada con motivo → corregida → aprobada por el admin", async ({ page, browser }) => {
  const name = `Farmacia Verificación ${uniq()}`;
  await page.goto("/login");
  await page.locator(".role-card--pharmacy").click();
  await page.getByRole("button", { name: "¿Nuevo? Regístrate" }).click();
  await page.getByLabel("Nombre de la sucursal").fill(name);
  await page.getByLabel("Correo electrónico").fill(`ver-${uniq()}@example.com`);
  await page.getByLabel("Contraseña").fill(PASSWORD);
  await page.getByLabel("Dirección").fill("Calle Verificación 1");
  await page.getByLabel("Teléfono").fill("809-555-7777");
  await page.getByLabel("RNC").fill("131234567");
  await page.getByLabel("Habilitación de Salud Pública (MISPAS)").fill("HAB-OLD-1");
  await page.getByLabel("Registro Mercantil (opcional)").fill("98765SD");
  await page.getByLabel(/Acepto los Términos de uso y la Política de privacidad/).check();
  await page.getByRole("button", { name: "Registrarse" }).click();
  await expect(page).toHaveURL(/\/farmacia$/);
  await expect(page.locator(".emr-status--pending")).toHaveText("En verificación");
  await expect(page.getByText("1-31-23456-7")).toBeVisible();
  await page.getByRole("button", { name: "Activar plan" }).click();
  await expect(page.locator(".emr-status--active")).toHaveText("Activa");
  await search(page);
  await expect(page.getByRole("alert")).toContainText("verificación");

  // --- Admin (separate browser context) ---
  const adminCtx = await browser.newContext();
  const admin = await adminCtx.newPage();
  await loginUi(admin, ADMIN_USER, ADMIN_PASSWORD);
  await expect(admin).toHaveURL(/\/admin$/);
  await admin.getByRole("tab", { name: "Farmacias y laboratorios" }).click();
  await expect(admin).toHaveURL(/tab=establecimientos/);
  const card = admin.locator(".admin-facility", { hasText: name });
  await expect(card).toBeVisible();
  await expect(card).toContainText("1-31-23456-7 (empresa)");
  await expect(card).toContainText("HAB-OLD-1");
  await expect(card).toContainText("98765SD");
  const dgii = card.getByRole("link", { name: /Consultar en la DGII/ });
  await expect(dgii).toHaveAttribute("href", /^https:\/\/dgii\.gov\.do\//);
  await expect(dgii).toHaveAttribute("target", "_blank");
  await expect(dgii).toHaveAttribute("rel", /noopener/);

  await card.getByRole("button", { name: "Rechazar" }).click();
  await card.getByLabel("Motivo (lo verá el establecimiento)").fill("Habilitación vencida");
  await card.getByRole("button", { name: "Confirmar rechazo" }).click();
  await expect(card).toHaveCount(0); // left the "Pendientes" list
  await admin.getByRole("button", { name: "Rechazados" }).click();
  await expect(admin.locator(".admin-facility", { hasText: name })).toContainText("Habilitación vencida");

  // --- Pharmacy sees the reason, fixes the habilitación → back to review ---
  await page.locator("#site-nav").getByRole("link", { name: "Perfil" }).click();
  await expect(page.locator(".emr-status--rejected")).toHaveText("No verificada");
  await expect(page.getByText(/Motivo: Habilitación vencida/)).toBeVisible();
  await page.getByRole("button", { name: "Editar datos legales" }).click();
  await expect(page.getByText(/tu cuenta vuelve a revisión/)).toBeVisible();
  await page.getByRole("form", { name: "Editar datos legales" }).getByLabel("Habilitación de Salud Pública (MISPAS)").fill("HAB-NEW-2");
  await page.getByRole("button", { name: "Guardar y enviar a revisión" }).click();
  await expect(page.getByText("Datos guardados.")).toBeVisible();
  await expect(page.locator(".emr-status--pending")).toHaveText("En verificación");

  // --- Admin approves ---
  await admin.getByRole("button", { name: "Pendientes" }).click();
  const again = admin.locator(".admin-facility", { hasText: name });
  await expect(again).toContainText("HAB-NEW-2");
  await again.getByRole("button", { name: "Aprobar" }).click();
  // Phase 4: approving asks until when the habilitación is valid (default: +1 year).
  const approveForm = again.getByRole("form", { name: "Confirmar aprobación" });
  await expect(approveForm.getByLabel("Habilitación válida hasta")).not.toHaveValue("");
  await approveForm.getByLabel("Habilitación válida hasta").fill("2030-06-30");
  await approveForm.getByRole("button", { name: "Confirmar aprobación" }).click();
  await expect(again).toHaveCount(0);
  await admin.getByRole("button", { name: "Verificados" }).click();
  const verifiedRow = admin.locator(".admin-facility", { hasText: name });
  await expect(verifiedRow.locator(".emr-status--verified")).toHaveText("Verificada");
  await expect(verifiedRow.getByTestId("license-until")).toContainText("2030");
  await adminCtx.close();

  // --- Now the pharmacy can search ---
  await page.reload();
  await expect(page.locator(".emr-status--verified")).toHaveText("Verificada");
  await expect(page.getByTestId("license-until")).toContainText("2030");
  await search(page);
  await expect(page.getByRole("heading", { name: "Juan Pérez" })).toBeVisible();
  // Allergies as tags in the header (pharmacies see them before dispensing).
  await expect(page.locator(".emr-profile .patient-tag--allergy").first()).toBeVisible();
});
