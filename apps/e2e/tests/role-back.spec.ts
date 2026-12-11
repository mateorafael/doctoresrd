/**
 * E2E: back navigation after switching roles.
 */
import { expect, test } from "../support/fixtures";

/** «Cambiar tipo de cuenta» sits right below the title in every login type, doctors included. */
test.describe("Cambiar tipo de cuenta", () => {
  for (const [tipo, title] of [
    ["paciente", "Acceso de pacientes"],
    ["farmacia", null],
    ["laboratorio", null],
  ] as const) {
    test(`${tipo}: el botón está justo debajo del título y vuelve al selector`, async ({ page }) => {
      await page.goto(`/login?tipo=${tipo}`);
      const back = page.getByRole("button", { name: /Cambiar tipo de cuenta/ });
      await expect(back).toBeVisible();
      const h1 = await page.locator("h1").boundingBox();
      const b = await back.boundingBox();
      expect(b!.y).toBeGreaterThanOrEqual(h1!.y + h1!.height - 1);
      if (title) await expect(page.locator("h1")).toHaveText(title);
      await back.click();
      await expect(page.locator(".role-card")).toHaveCount(4);
    });
  }

  test("doctor: /doctor también lo muestra y lleva al selector", async ({ page }) => {
    await page.goto("/doctor");
    const back = page.getByRole("button", { name: /Cambiar tipo de cuenta/ });
    await expect(back).toBeVisible();
    const h1 = await page.locator("h1").boundingBox();
    const b = await back.boundingBox();
    expect(b!.y).toBeGreaterThanOrEqual(h1!.y + h1!.height - 1);
    await back.click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.locator(".role-card")).toHaveCount(4);
  });
});
