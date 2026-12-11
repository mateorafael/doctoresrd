/**
 * E2E: dental notes in the medical record.
 */
import type { Page } from "@playwright/test";
import { DEMO_PASSWORD, DOCTORS } from "../support/env";
import { expect, loginDoctorUi, test } from "../support/fixtures";

const PATIENT = { email: "paciente@example.com", name: "Juan Pérez", cedula: "001-1234567-8" };

test("nota dental: el médico marca dientes en el odontograma, la guarda, la expande, descarga el PDF; el paciente la ve; la farmacia no", async ({ page }) => {
  await loginDoctorUi(page, DOCTORS.maria.email);
  await page.locator("#site-nav").getByRole("link", { name: "Buscar Paciente" }).click();
  await page.getByLabel("Cédula").fill(PATIENT.cedula);
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Expediente médico" })).toBeVisible();

  await page.getByRole("button", { name: "+ Agregar entrada" }).click();
  const form = page.getByRole("form", { name: "Agregar entrada" });
  await form.getByLabel("Tipo de entrada").selectOption("dental_note");
  await expect(form.getByTestId("dental-fields")).toBeVisible();
  // Sin dientes no se puede guardar una obturación.
  await form.getByRole("button", { name: /Guardar|Firmar/ }).click();
  await expect(form.getByText(/Marca al menos un diente/)).toBeVisible();

  await form.locator('[data-tooth="16"]').click();
  await form.locator('[data-tooth="26"]').click();
  await form.locator('[data-tooth="55"]').click();
  await form.getByRole("checkbox", { name: "26 Mesial" }).check();
  await form.getByRole("checkbox", { name: "26 Oclusal / incisal" }).check();
  await expect(form.getByTestId("odonto-summary")).toContainText("16 · 26 (M, O) · 55");
  await form.getByTestId("dental-procedure").selectOption("obturacion");
  await form.getByLabel("Diagnóstico").fill("Caries oclusal profunda");
  await form.getByLabel("Plan de tratamiento").fill("Control en 6 meses");
  await form.getByRole("button", { name: /Guardar|Firmar/ }).click();

  const item = page.locator('.record-item[data-entry-type="dental_note"]').first();
  await expect(item).toBeVisible();
  await expect(item).toContainText("Nota dental");
  await item.locator(".record-item__head").click();
  await expect(item.getByTestId("dental-teeth")).toContainText("16 · 26 (M, O) · 55");
  await expect(item).toContainText("Caries oclusal profunda");
  const [dl] = await Promise.all([page.waitForEvent("download"), item.getByRole("button", { name: "Descargar nota dental (PDF)" }).click()]);
  expect(dl.suggestedFilename()).toMatch(/^nota-dental-.*\.pdf$/);

  // El paciente la ve.
  await page.evaluate(() => window.localStorage.clear());
  await page.context().clearCookies();
  await page.goto("/login");
  await page.locator(".role-card--patient").click();
  await page.getByLabel("Correo electrónico").fill(PATIENT.email);
  await page.getByLabel("Contraseña").fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await expect(page.locator('.record-item[data-entry-type="dental_note"]').first()).toBeVisible();
});

/** Logs in the demo pharmacy. */
async function pharmacyLogin(page: Page) {
  await page.goto("/login");
  await page.locator(".role-card--pharmacy").click();
  await page.getByLabel("Correo electrónico").fill("farmacia@example.com");
  await page.getByLabel("Contraseña").fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
}

test("nota dental: la farmacia no la ve", async ({ page }) => {
  await pharmacyLogin(page);
  await page.locator("#site-nav").getByRole("link", { name: "Buscar Paciente" }).click();
  await page.getByLabel("Cédula").fill(PATIENT.cedula);
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(page.getByRole("heading", { name: PATIENT.name })).toBeVisible();
  await expect(page.locator('.record-item[data-entry-type="dental_note"]')).toHaveCount(0);
});
