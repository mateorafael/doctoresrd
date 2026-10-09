import { expect, test } from "../support/fixtures";

test.describe("Política de Privacidad", () => {
  test("/privacidad carga directamente y se enlaza desde el pie de página", async ({ page, pageErrors }) => {
    await page.goto("/privacidad");
    await expect(page.getByRole("heading", { level: 1, name: "Política de privacidad" })).toBeVisible();
    await expect(page.getByText(/\d{1,2} de [a-z]+ de 20\d{2}/).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "privacidad@doctoresrd.com" }).first()).toBeVisible();

    await page.goto("/");
    await page.locator(".site-footer").getByRole("link", { name: "Política de privacidad" }).click();
    await expect(page).toHaveURL(/\/privacidad$/);
    await expect(page.getByRole("heading", { level: 1, name: "Política de privacidad" })).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
});
