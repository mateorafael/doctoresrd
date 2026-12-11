/**
 * E2E: problem reports reach the admin.
 */
import { ADMIN_PASSWORD, ADMIN_USER, DOCTORS } from "../support/env";
import { addDays, bookSlot, expect, loginUi, nextWeekMonday, openSlots, test } from "../support/fixtures";

test("reportar problema llega a Admin → Reportes; admin entra a /admin; Registro muestra citas", async ({
  page,
  api,
  pageErrors,
}) => {
  const marker = `Reporte E2E ${Date.now().toString(36)}`;

  // --- Anyone can report a problem from the footer. ---
  await page.goto("/");
  await page.locator(".site-footer").getByRole("button", { name: /Reportar problema/ }).click();
  const dialog = page.getByRole("dialog", { name: /Reportar/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("combobox", { name: /Tipo de problema/ }).selectOption("appointment");
  await dialog.getByLabel("Descripción").fill(`${marker}: no pude ver los horarios del jueves.`);
  await dialog.getByLabel(/Correo de contacto/).fill("reporte.e2e@example.com");
  await dialog.getByRole("button", { name: "Enviar reporte" }).click();
  await expect(dialog.getByText("Gracias, recibimos tu reporte.")).toBeVisible();
  await dialog.getByRole("button", { name: "Cerrar" }).first().click();

  // A booking so the Registro has a "Cita creada" event from this run.
  const monday = nextWeekMonday();
  const slot = (await openSlots(api, DOCTORS.luis.id, "loc-3", monday, addDays(monday, 7)))[0];
  expect(slot, "an open slot for Dr. Luis next week").toBeTruthy();
  const date = new Date(new Date(slot.start).getTime() - 4 * 3600_000).toISOString().slice(0, 10);
  const hm = new Date(new Date(slot.start).getTime() - 4 * 3600_000).toISOString().slice(11, 16);
  const booking = await bookSlot(api, { doctorId: DOCTORS.luis.id, locationId: "loc-3", date, hm, patientName: "Registro E2E" });

  // --- Admin logs in through the same portal and lands on /admin. ---
  await loginUi(page, ADMIN_USER, ADMIN_PASSWORD);
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole("tab", { name: "Médicos" })).toHaveAttribute("aria-selected", "true");

  // Reportes tab.
  await page.getByRole("tab", { name: "Reportes" }).click();
  await expect(page).toHaveURL(/tab=reportes/);
  const report = page.locator(".admin-report", { hasText: marker });
  await expect(report).toBeVisible();
  await expect(report).toContainText("Problema con una cita");
  await expect(report).toContainText("reporte.e2e@example.com");

  // Registro tab: booking events (search by the booking id to find this run's event).
  await page.getByRole("tab", { name: /Registro/ }).click();
  await expect(page).toHaveURL(/tab=registro/);
  const created = page.locator(".event-row", { hasText: "Cita creada" });
  await expect(created.first()).toBeVisible();
  const filters = page.locator("#event-filters");
  if (!(await filters.locator('input[type="search"]').isVisible())) {
    await page.locator(".event-filters-toggle").click();
  }
  await filters.locator('input[type="search"]').fill(booking.id);
  await filters.locator('button[type="submit"]').click();
  await expect(page.locator(".event-row", { hasText: "Cita creada" })).toHaveCount(1);
  await page.locator(".event-row__head").first().click();
  await expect(page.locator(".event-details").first()).toContainText(booking.id);
  expect(pageErrors).toEqual([]);
});
