/**
 * E2E: dialogs work with the keyboard (focus, Escape).
 */
import { expect, test } from "../support/fixtures";

// QA P12-04: modal dialogs must keep keyboard focus inside while open and give it
// back to the button that opened them when they close.
test("Reportar problema: el foco queda atrapado en el diálogo y vuelve al botón al cerrar", async ({ page }) => {
  await page.goto("/");
  const trigger = page.locator(".site-footer").getByRole("button", { name: /Reportar problema/ });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: /Reportar/ });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: /Tipo de problema/ })).toBeFocused();

  const insideDialog = () =>
    page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'));
  for (let i = 0; i < 15; i++) {
    await page.keyboard.press("Tab");
    expect(await insideDialog(), `Tab #${i + 1} stays inside the dialog`).toBe(true);
  }
  for (let i = 0; i < 15; i++) {
    await page.keyboard.press("Shift+Tab");
    expect(await insideDialog(), `Shift+Tab #${i + 1} stays inside the dialog`).toBe(true);
  }

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});
