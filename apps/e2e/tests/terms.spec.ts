/**
 * E2E: terms acceptance.
 */
import { expect, test } from "../support/fixtures";

/**
 * Términos de uso: /terminos page + footer link, and the explicit,
 * unchecked-by-default consent checkbox that blocks every sign-up until ticked.
 */
test("footer links /terminos; the page names the operator", async ({ page }) => {
  await page.goto("/");
  const footer = page.locator("footer");
  await expect(footer.getByRole("link", { name: "Política de privacidad" })).toBeVisible();
  await footer.getByRole("link", { name: "Términos de uso" }).click();
  await expect(page).toHaveURL(/\/terminos$/);
  await expect(page.getByRole("heading", { level: 1, name: /^Términos de Servicio de DoctoresRD/ })).toBeVisible();
  // The operator identity is behind the "Ver datos de contacto" link (RNC and address on request).
  await expect(page.getByText("Partes.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Ver datos de contacto" })).toBeVisible();
});

test("paciente sign-up is blocked until the terms checkbox is ticked", async ({ page }) => {
  await page.goto("/login");
  await page.locator(".role-card--patient").click();
  await page.getByRole("button", { name: "¿Nuevo? Regístrate" }).click();
  const box = page.getByTestId("terms-checkbox").getByRole("checkbox");
  await expect(box).not.toBeChecked();
  await page.getByLabel("Nombre completo").fill("Paciente Términos E2E");
  await page.getByLabel("Cédula").fill("944-1234567-1");
  await page.getByLabel("Correo electrónico").fill(`terminos-${Date.now()}@example.com`);
  await page.getByLabel("Contraseña").fill("Contraseña-Segura-2026");
  await page.getByRole("button", { name: "Registrarse" }).click();
  await expect(page).toHaveURL(/\/login/);
  expect(await box.evaluate((el) => (el as HTMLInputElement).validity.valueMissing)).toBe(true);
  await box.check();
  await page.getByRole("button", { name: "Registrarse" }).click();
  await expect(page).toHaveURL(/\/paciente$/);
});

test("doctor and farmacia sign-up forms show the unchecked checkbox", async ({ page }) => {
  await page.goto("/doctor");
  await page.getByRole("button", { name: "¿Nuevo? Regístrate" }).click();
  await expect(page.getByTestId("terms-checkbox").getByRole("checkbox")).not.toBeChecked();
  await page.goto("/login");
  await page.locator(".role-card--pharmacy").click();
  await page.getByRole("button", { name: "¿Nuevo? Regístrate" }).click();
  await expect(page.getByTestId("terms-checkbox").getByRole("checkbox")).not.toBeChecked();
});
