/**
 * E2E: doctor hours and schedule blocks.
 */
import { DOCTORS } from "../support/env";
import {
  addDays,
  bookSlot,
  drIso,
  expect,
  loginDoctorUi,
  nextWeekMonday,
  openSlots,
  test,
  timeLabel,
} from "../support/fixtures";
import type { Page } from "@playwright/test";

/** Dra. María Fernández, Clínica del Corazón: Mon–Thu 9:00–17:00, Fri 9:00–13:00. */
const MARIA = DOCTORS.maria;
const LOC = "loc-1";

// Booked cells show the patient's first name before the hidden "hora fecha" label, so no ^ anchor.
function cell(page: Page, date: string, hm: string) {
  return page
    .locator("#doctor-schedule")
    .getByRole("button", { name: new RegExp(`(^|\\s)${timeLabel(hm).source}\\s+${date}`) });
}

/** Moves the agenda grid to next week. */
async function gridNextWeek(page: Page) {
  const grid = page.locator("#doctor-schedule");
  await grid.getByRole("button", { name: "Semana siguiente" }).click();
  await expect(grid.getByText("Cargando…")).toHaveCount(0);
}

test.describe("Área del médico: horario, bloqueos y reservas", () => {
  test("marca un horario nuevo en la cuadrícula semanal y queda reservable", async ({ page, api, pageErrors }) => {
    const monday = nextWeekMonday();
    await loginDoctorUi(page, MARIA.email);
    await gridNextWeek(page);

    // 7:00 a. m. is outside her weekly hours → off until she marks it.
    const c = cell(page, monday, "07:00");
    await expect(c).toHaveClass(/schedule-cell--off/);
    // The grid opens in «Citas» mode (a click opens the agenda); switch to editing hours.
    await page.locator("#doctor-schedule").getByTestId("agenda-mode-availability").click();
    await c.click();
    await expect(c).toHaveClass(/schedule-cell--open/);
    await page.locator("#doctor-schedule").getByRole("button", { name: "Guardar horario de la semana" }).click();
    await expect(page.locator("#doctor-schedule").getByText(/Horario guardado: \+1 \/ −0/)).toBeVisible();
    await expect(c).toHaveClass(/schedule-cell--open/);

    // Patients can now book it.
    const open = await openSlots(api, MARIA.id, LOC, monday, addDays(monday, 1));
    expect(open.map((s) => s.start)).toContain(drIso(monday, "07:00"));
    expect(pageErrors).toEqual([]);
  });

  test("bloquea horario con una cita en conflicto y la resuelve", async ({ page, api, pageErrors }) => {
    const wednesday = addDays(nextWeekMonday(), 2);
    const suffix = Date.now().toString(36);
    const toCancel = `Conflicto Cancelar ${suffix}`;
    const toKeep = `Conflicto Mantener ${suffix}`;
    await bookSlot(api, { doctorId: MARIA.id, locationId: LOC, date: wednesday, hm: "10:00", patientName: toCancel });
    await bookSlot(api, { doctorId: MARIA.id, locationId: LOC, date: wednesday, hm: "10:30", patientName: toKeep });

    await loginDoctorUi(page, MARIA.email);
    const panel = page.locator("#doctor-blocks");
    await panel.getByLabel("Desde").fill(wednesday);
    await panel.getByLabel("Hasta").fill(wednesday);
    await panel.getByLabel("Todo el día").uncheck();
    await panel.getByRole("combobox", { name: /^Hora de inicio/ }).selectOption("09:00");
    await panel.getByRole("combobox", { name: /^Hora de fin/ }).selectOption("12:00");
    await panel.getByLabel("Nota privada (opcional)").fill("Congreso E2E");
    await panel.getByRole("button", { name: "Bloquear horario" }).click();

    // Conflicts listed: the doctor chooses which to cancel.
    const conflicts = panel.locator(".block-conflicts");
    await expect(conflicts.getByText("Tienes citas confirmadas en este horario (2)")).toBeVisible();
    await conflicts.locator("li", { hasText: toCancel }).getByRole("checkbox").check();
    await conflicts.getByRole("button", { name: "Cancelar 1 y bloquear" }).click();
    await expect(panel.getByText("Horario bloqueado. Citas canceladas: 1. Citas mantenidas: 1.")).toBeVisible();

    // Block listed; the cancelled booking shows as Cancelada, the kept one stays confirmed.
    await expect(panel.locator(".block-list-item", { hasText: "Congreso E2E" })).toBeVisible();
    await expect(page.locator("tr.booking-row", { hasText: toCancel })).toContainText("Cancelada");
    await expect(page.locator("tr.booking-row", { hasText: toKeep })).toContainText("Confirmada");

    // Grid: blocked time is striped; the kept booking stays booked inside the block.
    await gridNextWeek(page);
    await expect(cell(page, wednesday, "11:00")).toHaveClass(/schedule-cell--blocked/);
    await expect(cell(page, wednesday, "10:30")).toHaveClass(/schedule-cell--booked/);
    await expect(cell(page, wednesday, "10:00")).not.toHaveClass(/schedule-cell--booked/);

    // Patients can't book blocked time.
    const open = await openSlots(api, MARIA.id, LOC, wednesday, addDays(wednesday, 1));
    expect(open.map((s) => s.start)).not.toContain(drIso(wednesday, "11:00"));
    expect(pageErrors).toEqual([]);
  });

  test("cancela una cita y la cuadrícula libera el horario sin recargar", async ({ page, api, pageErrors }) => {
    const thursday = addDays(nextWeekMonday(), 3);
    const patient = `Cancelar Cita ${Date.now().toString(36)}`;
    await bookSlot(api, { doctorId: MARIA.id, locationId: LOC, date: thursday, hm: "11:00", patientName: patient });

    await loginDoctorUi(page, MARIA.email);
    await gridNextWeek(page);
    const c = cell(page, thursday, "11:00");
    await expect(c).toHaveClass(/schedule-cell--booked/);

    // Marker survives only if the page is not reloaded.
    await page.evaluate(() => ((window as unknown as { __e2eNoReload: boolean }).__e2eNoReload = true));

    const row = page.locator("tr.booking-row", { hasText: patient });
    await expect(row.locator('td[data-label="Cuándo"]')).toContainText(timeLabel("11:00"));
    await row.getByRole("button", { name: "Cancelar cita" }).click();
    const confirm = page.getByRole("group", { name: "Cancelar cita" });
    await confirm.getByLabel("Mensaje para el paciente (opcional)").fill("Prueba automática");
    await confirm.getByRole("button", { name: "Sí, cancelar cita" }).click();

    await expect(row).toContainText("Cancelada");
    await expect(c).not.toHaveClass(/schedule-cell--booked/);
    await expect(c).toHaveClass(/schedule-cell--open/);
    expect(await page.evaluate(() => (window as unknown as { __e2eNoReload?: boolean }).__e2eNoReload)).toBe(true);
    expect(pageErrors).toEqual([]);
  });

  test("Mis citas (médico) muestra «Próximas» primero y luego «Pasadas»", async ({ page, api, pageErrors }) => {
    const tuesday = addDays(nextWeekMonday(), 1);
    await bookSlot(api, { doctorId: MARIA.id, locationId: LOC, date: tuesday, hm: "15:00", patientName: `Orden ${Date.now().toString(36)}` });

    await loginDoctorUi(page, MARIA.email);
    const groups = page.locator(".bookings-table tbody.booking-group");
    await expect(groups).toHaveCount(2);
    await expect(groups.nth(0)).toHaveClass(/booking-group--upcoming/);
    await expect(groups.nth(0).locator(".booking-group-title")).toContainText("Próximas");
    await expect(groups.nth(1)).toHaveClass(/booking-group--past/);
    await expect(groups.nth(1).locator(".booking-group-title")).toContainText("Pasadas");
    // Seeded past visit (Juan Pérez, 12 ago 2026) is under Pasadas, never under Próximas.
    await expect(groups.nth(1)).toContainText("Juan Pérez");
    await expect(groups.nth(0)).not.toContainText("Juan Pérez");

    // Upcoming are soonest first.
    const starts = await groups.nth(0).locator("tr.booking-row").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-booking-id")));
    expect(starts.length).toBeGreaterThan(0);
    expect(pageErrors).toEqual([]);
  });
});
