/**
 * E2E: booking times stay in Dominican time whatever the browser's zone.
 */
import { DOCTORS } from "../support/env";
import {
  addDays,
  drIso,
  expect,
  loginDoctorUi,
  nextWeekMonday,
  openSlots,
  test,
  timeLabel,
  uniqueCedula,
} from "../support/fixtures";

/**
 * Regression test for the time bug: a patient whose computer is in a far time zone
 * (Tokyo, UTC+9 — 13 hours ahead of Santo Domingo) picks 2:30 p. m. Every step, and
 * the doctor's "Mis reservas", must say 2:30 p. m. (Dominican time).
 */
test.use({ timezoneId: "Asia/Tokyo" });

const ANA_LOC = "loc-4"; // Pediatría Este, Mon–Thu 8:00–16:00
const HM = "14:30";

/** Accessible name of a slot cell. */
function cellName(date: string): RegExp {
  // Booked cells prefix the patient's first name; the "hora fecha" tail is what identifies the cell.
  return new RegExp(`(^|\\s)${timeLabel(HM).source}\\s+${date}$`);
}

test("paciente reserva 2:30 p. m. desde Tokio y todo muestra 2:30 p. m.", async ({ page, api, pageErrors }) => {
  // Browser really is in Tokyo.
  const tz = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(tz).toBe("Asia/Tokyo");

  // First weekday of next week (Tue–Thu) whose 2:30 p. m. slot is still open.
  const monday = nextWeekMonday();
  const open = await openSlots(api, DOCTORS.ana.id, ANA_LOC, monday, addDays(monday, 7));
  const date = [1, 2, 3].map((i) => addDays(monday, i)).find((d) => open.some((s) => s.start === drIso(d, HM)));
  expect(date, "an open 2:30 p. m. slot next week").toBeTruthy();
  const day = date!;
  const patient = `Paciente Tokio ${Date.now().toString(36)}`;

  // 1) Public profile week grid: the 2:30 p. m. row.
  await page.goto(`/doctors/${DOCTORS.ana.id}`);
  const card = page.locator("#profile-booking");
  await card.getByRole("button", { name: "Semana siguiente" }).click();
  const cell = card.getByRole("button", { name: cellName(day) });
  await expect(cell).toBeEnabled();
  await cell.click();

  // 2) Inline booking form (under the grid, no /book page) header.
  const form = page.getByTestId("inline-booking-form");
  await expect(form).toBeVisible();
  const when = page.locator(".inline-booking .booking-when");
  await expect(when).toContainText(timeLabel(HM));
  await expect(when).not.toContainText(/3:30|1:30|3:30 a\. m\./);

  await page.getByLabel("Nombre completo").fill(patient);
  await form.locator('input[name="cedula"]').fill(uniqueCedula());
  await page.getByLabel("Teléfono").fill("8095550142");
  await page.getByLabel("Correo electrónico").fill("tokio.e2e@example.com");
  await page.getByRole("button", { name: "Confirmar reserva" }).click();

  // 3) Confirmation: 2:30 p. m. – 3:00 p. m.
  await expect(page.getByText("¡Cita reservada!")).toBeVisible();
  const confirm = page.locator(".booking-confirm-when");
  await expect(confirm).toContainText(timeLabel(HM));
  await expect(confirm).toContainText(timeLabel("15:00"));

  // Stored instant is 18:30Z (2:30 p. m. at UTC-4), not shifted by the browser zone.
  const token = (
    await (await api.post("/auth/doctor/login", { data: { email: DOCTORS.ana.email, password: "password123" } })).json()
  ).token as string;
  const mine = (await (await api.get("/doctors/me/bookings", { headers: { Authorization: `Bearer ${token}` } })).json()) as {
    patientName: string;
    start: string;
  }[];
  expect(mine.find((b) => b.patientName === patient)?.start).toBe(drIso(day, HM));

  // 4) Doctor (same Tokyo browser): Mis reservas under "Próximas" shows 2:30 p. m.
  await loginDoctorUi(page, DOCTORS.ana.email);
  const upcoming = page.locator(".booking-group--upcoming");
  const row = upcoming.locator("tr.booking-row", { hasText: patient });
  await expect(row).toBeVisible();
  await expect(row.locator('td[data-label="Cuándo"]')).toContainText(timeLabel(HM));

  // 5) Doctor week grid: that 2:30 p. m. cell is booked.
  const grid = page.locator("#doctor-schedule");
  await grid.getByRole("button", { name: "Semana siguiente" }).click();
  const bookedCell = grid.getByRole("button", { name: cellName(day) });
  await expect(bookedCell).toHaveClass(/schedule-cell--booked/);
  // «Citas» mode lets the doctor open it; in «Editar disponibilidad» a booked slot is locked.
  await grid.getByTestId("agenda-mode-availability").click();
  await expect(bookedCell).toBeDisabled();
  expect(pageErrors).toEqual([]);
});
