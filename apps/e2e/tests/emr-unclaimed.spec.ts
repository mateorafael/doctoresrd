/**
 * E2E: doctor-created patient profile claimed later with the claim code.
 */
import type { Browser, Page } from "@playwright/test";
import { DOCTORS } from "../support/env";
import { expect, loginDoctorUi, test } from "../support/fixtures";

/**
 * Doctor-created "no reclamado" profiles: the doctor creates the profile from
 * Buscar Paciente (cédula not found, confirm name + DOB), generates a one-time
 * code with a printable slip; the patient signs up with that cédula (only told
 * "Esta cédula ya tiene un perfil"), enters the code, then email + password and
 * lands on the same profile. The same kind of code later recovers the account
 * (new email/password) and signs out the old session.
 */
const PASSWORD = "Clave-E2E-segura-2026";
/** 1×1 PNG. */
const PNG_1PX = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

/** Unique suffix for test data. */
function uniq(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

/** Random 10 digits + the JCE check digit, formatted ###-#######-#. */
function validCedula(): string {
  let d = "8";
  while (d.length < 10) d += Math.floor(Math.random() * 10);
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    let n = Number(d[i]) * (i % 2 === 0 ? 1 : 2);
    if (n > 9) n -= 9;
    sum += n;
  }
  d += String((10 - (sum % 10)) % 10);
  return `${d.slice(0, 3)}-${d.slice(3, 10)}-${d.slice(10)}`;
}

/** Generates a claim code in the UI. */
async function generateCode(page: Page): Promise<string> {
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: /Generar código de recuperación/ }).click();
  const value = page.getByTestId("recovery-code-value");
  await expect(value).toHaveText(/^[2-9A-Z]{5}-[2-9A-Z]{5}$/);
  return (await value.textContent())!.trim();
}

/** New page in a fresh browser context. */
async function newPage(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext();
  return ctx.newPage();
}

test.describe("Perfil no reclamado + código de recuperación", () => {
  test("médico crea el perfil, genera el código; el paciente lo reclama y luego lo recupera", async ({ page, browser }) => {
    const cedula = validCedula();
    const name = `Paciente Sin Cuenta ${uniq()}`;

    // --- Doctor: cédula not found → create the profile (confirm name + DOB) ---
    await loginDoctorUi(page, DOCTORS.maria.email);
    await page.locator("#site-nav").getByRole("link", { name: "Buscar Paciente" }).click();
    await page.getByRole("search").getByLabel("Cédula").fill(cedula);
    await page.getByRole("button", { name: "Buscar", exact: true }).click();
    await expect(page.getByText("No encontramos un paciente con esa cédula. Puedes crear su perfil.")).toBeVisible();
    await page.getByRole("button", { name: /Crear perfil del paciente/ }).click();
    const form = page.getByTestId("create-patient");
    await expect(form.getByLabel("Cédula")).toHaveValue(cedula);
    await expect(form.locator('input[type="email"], input[type="password"]')).toHaveCount(0);
    await form.getByLabel("Nombre completo del paciente").fill(name);
    await form.getByLabel("Fecha de nacimiento").fill("1979-11-23");
    // Phone is required: Revisar refuses without it.
    await form.getByRole("button", { name: "Revisar" }).click();
    await expect(form.getByText("Escribe el teléfono del paciente.")).toBeVisible();
    await form.getByLabel("Teléfono", { exact: true }).fill("809-555-0142");
    // Optional photo (the API checks the bytes, not the name / declared type).
    await form.getByLabel("Foto (opcional)").setInputFiles({ name: "paciente.png", mimeType: "image/png", buffer: Buffer.from(PNG_1PX, "base64") });
    await form.getByRole("button", { name: "Revisar" }).click();
    const confirm = page.getByTestId("create-patient-confirm");
    await expect(confirm).toContainText(name);
    await expect(confirm).toContainText("809-555-0142");
    await expect(confirm.getByRole("img", { name: "Foto del paciente" })).toBeVisible();
    await expect(confirm).toContainText("1979");
    const save = confirm.getByRole("button", { name: "Guardar perfil" });
    await expect(save).toBeDisabled();
    await confirm.getByLabel(/Confirmé con el paciente/).check();
    await save.click();

    await expect(page.getByRole("heading", { name })).toBeVisible();
    await expect(page.getByText("Perfil creado.", { exact: false })).toBeVisible();
    await expect(page.locator(`img[src*="/media/"], img[src*="/uploads/"]`).first()).toBeAttached();
    await expect(page.getByTestId("recovery-code").getByText("No reclamado")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Expediente médico" })).toBeVisible();

    // --- Code: shown once with a printable slip ---
    const code = await generateCode(page);
    const slip = page.getByTestId("recovery-slip");
    await expect(slip).toContainText(name);
    await expect(slip).toContainText(cedula);
    await expect(slip).toContainText("Un solo uso");
    await page.evaluate(() => {
      (window as unknown as { __printed: boolean }).__printed = false;
      window.print = () => {
        (window as unknown as { __printed: boolean }).__printed = document.body.classList.contains("printing-slip");
      };
    });
    await page.getByRole("button", { name: /Imprimir/ }).click();
    expect(await page.evaluate(() => (window as unknown as { __printed: boolean }).__printed)).toBe(true);
    await page.getByRole("button", { name: "Listo, ocultar" }).click();
    await expect(page.getByTestId("recovery-code-value")).toHaveCount(0);

    // --- Patient: sign-up with that cédula → code → email + password ---
    const patient = await newPage(browser);
    const email = `reclamo-${uniq()}@example.com`;
    await patient.goto("/login");
    await patient.locator(".role-card--patient").click();
    await patient.getByRole("button", { name: "¿Nuevo? Regístrate" }).click();
    await patient.getByLabel("Nombre completo").fill("Otro Nombre");
    await patient.getByLabel("Cédula").fill(cedula);
    await patient.getByLabel("Correo electrónico").fill(email);
    await patient.getByLabel("Contraseña").fill(PASSWORD);
    await patient.getByLabel(/Acepto los Términos de uso y la Política de privacidad/).check();
    await patient.getByRole("button", { name: "Registrarse" }).click();
    const claim = patient.getByTestId("claim-form");
    await expect(claim.getByText("Esta cédula ya tiene un perfil.")).toBeVisible();
    await expect(claim).not.toContainText(name);
    await expect(claim.locator('input[type="password"]')).toHaveCount(0);
    // Wrong code first.
    await claim.getByLabel("Código").fill("ZZZZZ-ZZZZZ");
    await claim.getByRole("button", { name: "Continuar" }).click();
    await expect(claim.getByRole("alert")).toContainText("no es válido");
    await claim.getByLabel("Código").fill(code.toLowerCase());
    await claim.getByRole("button", { name: "Continuar" }).click();
    await expect(claim.getByText(/Código correcto/)).toBeVisible();
    await expect(claim.getByLabel("Correo electrónico")).toHaveValue(email);
    await claim.getByLabel("Contraseña").fill(PASSWORD);
    await claim.getByLabel(/Acepto los Términos de uso y la Política de privacidad/).check();
    await claim.getByRole("button", { name: "Guardar y entrar" }).click();
    await expect(patient).toHaveURL(/\/paciente$/);
    await expect(patient.getByText(name).first()).toBeVisible();
    await expect(patient.getByText(cedula).first()).toBeVisible();

    // --- Doctor: profile is now claimed; new code for recovery ---
    await page.getByRole("search").getByLabel("Cédula").fill(cedula);
    await page.getByRole("button", { name: "Buscar", exact: true }).click();
    await expect(page.getByRole("heading", { name })).toBeVisible();
    await expect(page.getByTestId("recovery-code")).toBeVisible();
    await expect(page.getByTestId("recovery-code").getByText("No reclamado")).toHaveCount(0);
    const recovery = await generateCode(page);
    await expect(page.getByTestId("recovery-slip")).toContainText("recuperar tu cuenta");

    // --- Patient lost access: recovery with cédula + code → new email/password ---
    const other = await newPage(browser);
    const newEmail = `recuperado-${uniq()}@example.com`;
    await other.goto("/login");
    await other.locator(".role-card--patient").click();
    await other.getByRole("button", { name: /Perdiste el acceso/ }).click();
    const rec = other.getByTestId("claim-form");
    await rec.getByLabel("Cédula").fill(cedula);
    await rec.getByLabel("Código").fill(recovery);
    await rec.getByRole("button", { name: "Continuar" }).click();
    await expect(rec.getByText(/Las sesiones anteriores se cerrarán/)).toBeVisible();
    await rec.getByLabel("Correo electrónico").fill(newEmail);
    await rec.getByLabel("Contraseña").fill(`${PASSWORD}-2`);
    await rec.getByLabel(/Acepto los Términos de uso y la Política de privacidad/).check();
    await rec.getByRole("button", { name: "Guardar y entrar" }).click();
    await expect(other).toHaveURL(/\/paciente$/);
    await expect(other.getByText(newEmail).first()).toBeVisible();

    // The old session is signed out.
    await patient.reload();
    await expect(patient).toHaveURL(/\/login/);
    await other.context().close();
    await patient.context().close();
  });

  test("la cédula debe tener un dígito verificador válido y hay que confirmar los datos", async ({ page }) => {
    await loginDoctorUi(page, DOCTORS.maria.email);
    await page.locator("#site-nav").getByRole("link", { name: "Buscar Paciente" }).click();
    const good = validCedula();
    const bad = `${good.slice(0, 12)}${(Number(good.slice(12)) + 1) % 10}`;
    await page.getByRole("search").getByLabel("Cédula").fill(bad);
    await page.getByRole("button", { name: "Buscar", exact: true }).click();
    await page.getByRole("button", { name: /Crear perfil del paciente/ }).click();
    const form = page.getByTestId("create-patient");
    await form.getByLabel("Nombre completo del paciente").fill("Nombre Prueba");
    await form.getByLabel("Fecha de nacimiento").fill("1990-01-01");
    await form.getByRole("button", { name: "Revisar" }).click();
    await expect(form.getByRole("alert")).toContainText("dígito verificador");
    await form.getByRole("button", { name: "Cancelar" }).click();
    await expect(page.getByTestId("create-patient")).toHaveCount(0);
  });
});
