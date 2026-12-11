/**
 * E2E: patient ARS data.
 */
import type { Page } from "@playwright/test";
import { DEMO_PASSWORD, DOCTORS } from "../support/env";
import { expect, loginDoctorUi, test } from "../support/fixtures";

/** Seguro médico: a doctor sets it in the patient header, the patient edits it, labs see it read-only. */
const PATIENT = { email: "paciente@example.com", name: "Juan Pérez", cedula: "001-1234567-8" };
const LAB = "laboratorio@example.com";

/** Logs in a patient, pharmacy or laboratory. */
async function loginAccount(page: Page, cls: "patient" | "pharmacy" | "lab", email: string): Promise<void> {
  await page.goto("/login");
  await page.locator(`.role-card--${cls}`).click();
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña").fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
}

test("seguro médico: el médico lo agrega, el paciente agrega un secundario, el laboratorio lo ve en solo lectura", async ({ page }) => {
  const num = `E2E-${Date.now().toString().slice(-7)}`;
  await loginDoctorUi(page, DOCTORS.maria.email);
  await page.locator("#site-nav").getByRole("link", { name: "Buscar Paciente" }).click();
  await page.getByLabel("Cédula").fill(PATIENT.cedula);
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(page.getByRole("heading", { name: PATIENT.name })).toBeVisible();

  const box = page.getByTestId("patient-insurance");
  await box.getByTestId("insurance-edit").click();
  if ((await box.getByTestId("insurance-row-0").count()) === 0) await box.getByTestId("insurance-add").click();
  await box.getByTestId("insurance-insurer-0").selectOption("senasa");
  await box.getByTestId("insurance-number-0").fill(num);
  await box.getByTestId("insurance-save").click();
  await expect(box.getByTestId("insurance-item-0")).toContainText("SeNaSa");
  await expect(box.getByTestId("insurance-item-0")).toContainText(num);

  // Invalid data is blocked with a message.
  await box.getByTestId("insurance-edit").click();
  await box.getByTestId("insurance-number-0").fill("");
  await box.getByTestId("insurance-save").click();
  await expect(box.getByRole("alert").or(box.locator(".status-message"))).toContainText(/afiliado|póliza/i);

  // The patient sees it on their profile and adds a secondary one.
  await page.context().clearCookies();
  await page.evaluate(() => window.localStorage.clear());
  await loginAccount(page, "patient", PATIENT.email);
  await expect(page.getByRole("heading", { name: "Mi perfil" })).toBeVisible();
  const mine = page.getByTestId("patient-insurance");
  await expect(mine.getByTestId("insurance-item-0")).toContainText(num);
  await mine.getByTestId("insurance-edit").click();
  await mine.getByTestId("insurance-number-0").fill(num);
  await mine.getByTestId("insurance-add").click();
  await mine.getByTestId("insurance-insurer-1").selectOption("other");
  await mine.getByTestId("insurance-other-1").fill("Seguro Externo");
  await mine.getByTestId("insurance-number-1").fill("EXT-0001");
  await mine.getByTestId("insurance-save").click();
  await expect(mine.getByTestId("insurance-item-1")).toContainText("Seguro Externo");

  // A laboratory sees both, without an edit button.
  await page.evaluate(() => window.localStorage.clear());
  await page.context().clearCookies();
  await loginAccount(page, "lab", LAB);
  await page.locator("#site-nav").getByRole("link", { name: "Buscar Paciente" }).click();
  await page.getByLabel("Cédula").fill(PATIENT.cedula);
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  const ro = page.getByTestId("patient-insurance");
  await expect(ro.getByTestId("insurance-item-0")).toContainText(num);
  await expect(ro.getByTestId("insurance-item-1")).toContainText("Seguro Externo");
  await expect(ro.getByTestId("insurance-edit")).toHaveCount(0);
});
