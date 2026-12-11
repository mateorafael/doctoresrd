/**
 * E2E: forgot-password flow.
 */
import { expect, test } from "../support/fixtures";

// "Olvidé mi contraseña": every role reaches the form and gets the same generic answer.
for (const [tipo, path] of [
  ["paciente", "/login?tipo=paciente"],
  ["farmacia", "/login?tipo=farmacia"],
  ["doctor", "/doctor"],
] as const) {
  test(`olvidé mi contraseña (${tipo}) muestra respuesta genérica`, async ({ page }) => {
    await page.goto(path);
    await page.getByRole("button", { name: "¿Olvidaste tu contraseña?" }).click();
    const form = page.getByTestId("forgot-password");
    await expect(form.getByRole("heading", { name: "Restablecer contraseña" })).toBeVisible();
    await form.getByLabel("Correo electrónico").fill(`nadie.${Date.now().toString(36)}@example.com`);
    await form.getByRole("button", { name: "Enviar enlace" }).click();
    await expect(form.getByText(/Si existe una cuenta con ese correo/)).toBeVisible();
    await form.getByRole("button", { name: "Volver a iniciar sesión" }).click();
    await expect(page.getByRole("button", { name: "¿Olvidaste tu contraseña?" })).toBeVisible();
  });
}
