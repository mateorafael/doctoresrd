/**
 * E2E: admin login.
 */
import { ADMIN_PASSWORD, ADMIN_USER } from "../support/env";
import { expect, loginUi, test } from "../support/fixtures";

/** Phones capitalize the first letter: "Admin" must still log in (password stays exact). */
test("admin entra con el usuario capitalizado («Admin») desde /doctor y desde /admin", async ({ page }) => {
  const capitalized = ADMIN_USER.charAt(0).toUpperCase() + ADMIN_USER.slice(1);
  await loginUi(page, capitalized, ADMIN_PASSWORD);
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole("tab", { name: "Médicos" })).toBeVisible();

  await page.evaluate(() => localStorage.clear());
  await page.goto("/admin");
  const user = page.getByLabel("Usuario");
  await expect(user).toHaveAttribute("autocapitalize", "none");
  await user.fill(capitalized);
  await page.getByLabel("Contraseña").fill(ADMIN_PASSWORD);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await expect(page.getByRole("tab", { name: "Médicos" })).toBeVisible();
});

test("contraseña de admin incorrecta en /doctor muestra el error de administrador", async ({ page }) => {
  await loginUi(page, ADMIN_USER, "no-es-la-clave");
  await expect(page.getByRole("alert")).toContainText("Usuario o contraseña de administrador incorrectos.");
  await expect(page).toHaveURL(/\/doctor$/);
});
