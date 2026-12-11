/**
 * E2E: admin deletes a user after typing their name.
 */
import { cedulaCheckDigitOk } from "@doctoresrd/shared";
import { ADMIN_PASSWORD, ADMIN_USER } from "../support/env";
import { adminToken, expect, loginUi, test } from "../support/fixtures";

/** Admin «Eliminar usuario completamente»: danger modal, typed confirmation, user really gone. */
function validCedula(): string {
  const base = String(800000000 + (Date.now() % 100000000)).padStart(10, "0");
  for (let d = 0; d < 10; d++) if (cedulaCheckDigitOk(base + d)) return base + d;
  throw new Error("no cédula");
}

test("elimina a un paciente: el botón se activa solo con la confirmación exacta y el usuario desaparece", async ({ page, api: request }) => {
  const tag = Date.now().toString(36);
  const name = `Purga Paciente ${tag}`;
  const email = `purga-${tag}@example.test`;
  const reg = await request.post("/auth/patient/register", {
    data: { acceptTerms: true, email, cedula: validCedula(), password: "Contraseña-Purga-2026", name },
  });
  expect(reg.ok(), await reg.text()).toBeTruthy();
  const id = ((await reg.json()) as { patient: { id: string } }).patient.id;

  await loginUi(page, ADMIN_USER, ADMIN_PASSWORD);
  await page.getByRole("tab", { name: "Usuarios" }).click();
  await page.getByPlaceholder(/Nombre, correo/).fill(name);
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await page.getByRole("button", { name: /Ver|Abrir/ }).first().click();
  await expect(page.getByRole("heading", { name })).toBeVisible();

  await page.getByTestId("purge-open").click();
  const dlg = page.getByTestId("purge-dialog");
  await expect(dlg).toBeVisible();
  const go = page.getByTestId("purge-confirm");
  await expect(go).toBeDisabled();
  await page.getByTestId("purge-confirm-input").fill("otro nombre");
  await expect(go).toBeDisabled();
  await page.getByTestId("purge-confirm-input").fill(name);
  await expect(go).toBeEnabled();
  await go.click();
  await expect(dlg).toHaveCount(0);

  const adm = await adminToken(request, ADMIN_USER, ADMIN_PASSWORD);
  const res = await request.get(`/admin/users/patient/${id}`, { headers: { Authorization: `Bearer ${adm}` } });
  expect(res.status()).toBe(404);
  const login = await request.post("/auth/patient/login", { data: { email, password: "Contraseña-Purga-2026" } });
  expect(login.ok()).toBeFalsy();
});

test("tutor con dependientes: hay que marcar «eliminar también a sus dependientes»", async ({ page, api: request }) => {
  const tag = Date.now().toString(36);
  const name = `Purga Tutor ${tag}`;
  const reg = await request.post("/auth/patient/register", {
    data: { acceptTerms: true, email: `purga-t-${tag}@example.test`, cedula: validCedula(), password: "Contraseña-Purga-2026", name },
  });
  expect(reg.ok(), await reg.text()).toBeTruthy();
  const { token } = (await reg.json()) as { token: string };
  const dep = await request.post("/patients/me/dependents", { headers: { Authorization: `Bearer ${token}` }, data: { name: `Hijo ${tag}`, birthDate: "2018-03-04" } });
  expect(dep.ok(), await dep.text()).toBeTruthy();

  await loginUi(page, ADMIN_USER, ADMIN_PASSWORD);
  await page.getByRole("tab", { name: "Usuarios" }).click();
  await page.getByPlaceholder(/Nombre, correo/).fill(name);
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await page.getByRole("button", { name: /Ver|Abrir/ }).first().click();
  await page.getByTestId("purge-open").click();
  await expect(page.getByTestId("purge-dialog")).toContainText(`Hijo ${tag}`);
  await page.getByTestId("purge-confirm-input").fill(name);
  await expect(page.getByTestId("purge-confirm")).toBeDisabled();
  await page.getByTestId("purge-deps").check();
  await expect(page.getByTestId("purge-confirm")).toBeEnabled();
  await page.getByTestId("purge-confirm").click();
  await expect(page.getByTestId("purge-dialog")).toHaveCount(0);
  await page.getByPlaceholder(/Nombre, correo/).fill(`${tag}`);
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(page.getByText(`Hijo ${tag}`)).toHaveCount(0);
});
