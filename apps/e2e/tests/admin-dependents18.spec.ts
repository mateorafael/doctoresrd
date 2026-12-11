/**
 * E2E: admin list of dependents who turned 18.
 */
import { ADMIN_PASSWORD, ADMIN_USER, DOCTORS } from "../support/env";
import { adminToken, doctorToken, expect, loginUi, test } from "../support/fixtures";

const TUTOR = { name: "Juan Pérez", cedula: "001-1234567-8" }; // adult demo patient

/** Admin «Dependientes 18+»: dependents who turned 18 and were not migrated yet (read-only). */
function dmyYearsAgo(years: number, extraDays: number): string {
  const d = new Date(Date.now() - 4 * 3600_000 - extraDays * 86_400_000);
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
}

test("lista a un dependiente que cumplió 18: contador, búsqueda, orden, tutor y enlace al perfil", async ({ page, api: request }) => {
  const tag = `Dep18 ${Date.now().toString(36)}`;
  const doc = await doctorToken(request, DOCTORS.maria.email);
  // A dependent always hangs off an ADULT patient (its tutor): the doctor opens the
  // tutor's profile (Buscar Paciente) and creates the dependent from there.
  const found = await request.post("/patients/lookup", { headers: { Authorization: `Bearer ${doc}` }, data: { cedula: TUTOR.cedula } });
  expect(found.ok(), await found.text()).toBeTruthy();
  const tutorId = ((await found.json()) as { patient?: { id: string }; id?: string }).patient?.id ?? (await found.json()).id;
  expect(tutorId, "tutor patient id").toBeTruthy();
  const mk = async (name: string) => {
    const res = await request.post(`/patients/${tutorId}/dependents`, {
      headers: { Authorization: `Bearer ${doc}` },
      data: { name, birthDate: dmyYearsAgo(10, 0).split("/").reverse().join("-") },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
    return (await res.json()) as { id?: string; dependent?: { id: string } };
  };
  const a = await mk(`${tag} Antigua`);
  const b = await mk(`${tag} Reciente`);
  const c = await mk(`${tag} Menor`);
  const idOf = (r: { id?: string; dependent?: { id: string } }) => (r.id ?? r.dependent?.id)!;
  // The admin corrects the birth dates (the existing edit): two of them are now 18+.
  const adm = await adminToken(request, ADMIN_USER, ADMIN_PASSWORD);
  for (const [r, d] of [[a, dmyYearsAgo(18, 300)], [b, dmyYearsAgo(18, 5)]] as const) {
    const res = await request.patch(`/admin/users/patient/${idOf(r)}`, { headers: { Authorization: `Bearer ${adm}` }, data: { birthDate: d } });
    expect(res.ok(), await res.text()).toBeTruthy();
  }
  expect(idOf(c)).toBeTruthy();

  await loginUi(page, ADMIN_USER, ADMIN_PASSWORD);
  await page.getByRole("tab", { name: "Dependientes 18+" }).click();
  await expect(page).toHaveURL(/tab=dependientes18/);
  await expect(page.locator('[data-counter="dep18"] .admin-user-counter__n')).not.toHaveText("…");
  await page.getByLabel("Buscar por nombre, tutor o cédula").fill(tag);
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  const rows = page.locator("[data-dep18]");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Antigua"); // most overdue first
  await expect(rows.nth(0)).toContainText("300 días sin migrar");
  await expect(rows.nth(0)).toContainText("Edad: 18");
  await expect(rows.nth(0)).toContainText(`Tutor: ${TUTOR.name}`);
  await expect(rows.nth(0)).toContainText("sin cédula");
  await expect(page.getByText(`${tag} Menor`)).toHaveCount(0);
  await page.getByLabel("Orden").selectOption("overdue_asc");
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(rows.nth(0)).toContainText("Reciente");
  // Link to the existing detail view (and back).
  await rows.nth(0).getByRole("button", { name: "Ver perfil" }).click();
  await expect(page.getByRole("heading", { name: `${tag} Reciente` })).toBeVisible();
});
