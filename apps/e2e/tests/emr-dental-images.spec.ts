/**
 * E2E: dental images in the medical record.
 */
import type { Page } from "@playwright/test";
import { DEMO_PASSWORD, DOCTORS } from "../support/env";
import { expect, loginDoctorUi, test } from "../support/fixtures";

const PATIENT = { email: "paciente@example.com", name: "Juan Pérez", cedula: "001-1234567-8" };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

test("imágenes dentales: el médico sube 2 imágenes, ve tipo y dientes, descarga el PDF; el paciente la ve; la farmacia no", async ({ page }) => {
  await loginDoctorUi(page, DOCTORS.maria.email);
  await page.locator("#site-nav").getByRole("link", { name: "Buscar Paciente" }).click();
  await page.getByLabel("Cédula").fill(PATIENT.cedula);
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Expediente médico" })).toBeVisible();

  await page.getByRole("button", { name: "+ Agregar entrada" }).click();
  const form = page.getByRole("form", { name: "Agregar entrada" });
  await form.getByLabel("Tipo de entrada").selectOption("dental_images");
  await expect(form.getByTestId("dental-images-fields")).toBeVisible();
  await form.getByLabel("Tipo de imagen").selectOption("panoramica");
  await form.getByLabel(/Dientes \(FDI/).fill("11, 21");
  await form.locator('input[type="file"]').setInputFiles([
    { name: "panoramica.png", mimeType: "image/png", buffer: PNG },
    { name: "periapical.png", mimeType: "image/png", buffer: PNG },
  ]);
  await form.getByRole("button", { name: /Guardar|Firmar/ }).click();

  const item = page.locator('.record-item[data-entry-type="dental_images"]').first();
  await expect(item).toBeVisible();
  await expect(item).toContainText("Imágenes dentales");
  await item.locator(".record-item__head").click();
  await expect(item.getByTestId("dental-images-details")).toContainText("Radiografía panorámica");
  await expect(item.getByTestId("dental-teeth")).toContainText("11 · 21");
  await expect(item.locator(".record-attachments")).toContainText("panoramica");
  const [dl] = await Promise.all([page.waitForEvent("download"), item.getByRole("button", { name: "Descargar imágenes dentales (PDF)" }).click()]);
  expect(dl.suggestedFilename()).toMatch(/^imagenes-dentales-.*\.pdf$/);

  await page.evaluate(() => window.localStorage.clear());
  await page.context().clearCookies();
  await page.goto("/login");
  await page.locator(".role-card--patient").click();
  await page.getByLabel("Correo electrónico").fill(PATIENT.email);
  await page.getByLabel("Contraseña").fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await expect(page.locator('.record-item[data-entry-type="dental_images"]').first()).toBeVisible();
});

/** Logs in the demo pharmacy. */
async function pharmacyLogin(page: Page) {
  await page.goto("/login");
  await page.locator(".role-card--pharmacy").click();
  await page.getByLabel("Correo electrónico").fill("farmacia@example.com");
  await page.getByLabel("Contraseña").fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
}

test("imágenes dentales: la farmacia no las ve", async ({ page }) => {
  await pharmacyLogin(page);
  await page.locator("#site-nav").getByRole("link", { name: "Buscar Paciente" }).click();
  await page.getByLabel("Cédula").fill(PATIENT.cedula);
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(page.getByRole("heading", { name: PATIENT.name })).toBeVisible();
  await expect(page.locator('.record-item[data-entry-type="dental_images"]')).toHaveCount(0);
});
