/**
 * E2E: doctor edits the profile.
 */
import { API_URL, DOCTORS } from "../support/env";
import { expect, loginDoctorUi, test } from "../support/fixtures";

/** Dra. Elena Vargas edits her profile; everything must show on the public profile. */
const ELENA = DOCTORS.elena;
const GEO_MATCH = { label: "Calle Duarte 10, Puerto Plata, República Dominicana", lat: 19.7934, lng: -70.6884 };

test("edita formación, enlace web, idiomas y agrega consultorio con mapa (geocodificación simulada)", async ({ page, pageErrors }) => {
  // Geocoding is mocked in the browser: the request never reaches our API, so CI
  // never calls Nominatim (all other external hosts are blocked by the fixture).
  const geocodeQueries: string[] = [];
  await page.route(`${API_URL}/geocode?**`, async (route) => {
    geocodeQueries.push(new URL(route.request().url()).searchParams.get("q") ?? "");
    await route.fulfill({ json: { results: [GEO_MATCH], cached: false, provider: "e2e-mock" } });
  });

  await loginDoctorUi(page, ELENA.email);
  const form = page.locator("form.stack-form", { has: page.getByRole("button", { name: "Guardar perfil" }) });

  // --- Formación: add a row, move it up, remove the first one. ---
  const rows = form.locator(".edu-rows > li");
  await expect(rows).toHaveCount(2);
  await form.getByRole("button", { name: "Agregar institución" }).click();
  await expect(rows).toHaveCount(3);
  await rows.nth(2).getByLabel("Universidad u hospital").fill("Hospital E2E Metropolitano");
  await rows.nth(2).getByLabel("Título o especialidad").fill("Diplomado en Ortodoncia Digital");
  await form.getByRole("button", { name: "Subir institución 3" }).click();
  await expect(rows.nth(1).getByLabel("Universidad u hospital")).toHaveValue("Hospital E2E Metropolitano");
  await form.getByRole("button", { name: "Quitar institución 1" }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).getByLabel("Universidad u hospital")).toHaveValue("Hospital E2E Metropolitano");
  await expect(rows.nth(1).getByLabel("Universidad u hospital")).toHaveValue("Universidad Iberoamericana (UNIBE)");

  // --- Sitio web: fixed https:// prefix, the doctor just types the domain. ---
  const website = form.locator("#profile-url-websiteUrl");
  await website.fill("clinica-e2e.do");
  await expect(form.locator(".url-field:has(#profile-url-websiteUrl) .url-input__prefix")).toHaveText("https://");
  await website.blur();
  await expect(form.locator("#profile-url-websiteUrl-error")).toHaveCount(0);

  // --- Idiomas: remove Francés, add Alemán. ---
  await form.getByRole("button", { name: "Quitar Francés" }).click();
  await expect(form.getByRole("button", { name: "Quitar Francés" })).toHaveCount(0);
  const addLang = form.locator("#profile-languages");
  await expect(addLang).toHaveAttribute("placeholder", "Agregar idioma…");
  await addLang.click();
  await addLang.fill("alem");
  await page.getByRole("option", { name: /Alemán/ }).click();
  await expect(form.getByRole("button", { name: "Quitar Alemán" })).toBeVisible();

  await form.getByRole("button", { name: "Guardar perfil" }).click();
  await expect(form.getByText("Perfil guardado")).toBeVisible();

  // --- Consultorio: name + address → mocked geocode places the pin; a click moves it. ---
  const editor = page.locator(".locations-editor");
  await editor.getByLabel("Nombre del consultorio").fill("Consultorio E2E Puerto Plata");
  await editor.getByLabel("Dirección").fill("Calle Duarte 10");
  await editor.getByLabel("Ciudad o sector (opcional)").fill("Puerto Plata");
  await expect(editor.getByText("Ubicamos la dirección en el mapa")).toBeVisible();
  expect(geocodeQueries.some((q) => q.includes("Calle Duarte 10"))).toBeTruthy();

  const lat = editor.locator('input[data-field="lat"]');
  const lng = editor.locator('input[data-field="lng"]');
  await expect(lat).toHaveValue(/^19\.79/);
  const before = { lat: await lat.inputValue(), lng: await lng.inputValue() };

  // Drag-free placement: click on the map next to the pin.
  const map = editor.locator(".location-map .leaflet-container");
  await expect(map).toBeVisible();
  await map.scrollIntoViewIfNeeded();
  const box = (await map.boundingBox())!;
  await map.click({ position: { x: box.width / 2 + 60, y: box.height / 2 + 40 } });
  await expect.poll(async () => `${await lat.inputValue()},${await lng.inputValue()}`).not.toBe(`${before.lat},${before.lng}`);
  const placedLat = Number(await lat.inputValue());
  const placedLng = Number(await lng.inputValue());
  expect(Math.abs(placedLat - GEO_MATCH.lat)).toBeLessThan(0.05);
  expect(Math.abs(placedLng - GEO_MATCH.lng)).toBeLessThan(0.05);

  await editor.getByRole("button", { name: "Agregar consultorio" }).click();
  await expect(editor.getByText("Consultorio agregado.")).toBeVisible();
  await expect(editor.locator(".location-edit-item", { hasText: "Consultorio E2E Puerto Plata" })).toBeVisible();

  // --- Public profile (logged out) shows it all. ---
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await page.goto(`/doctors/${ELENA.id}`);
  await expect(page.getByRole("heading", { level: 1, name: ELENA.name })).toBeVisible();
  await expect(page.locator("#profile-section-education .li-edu-institution")).toHaveText([
    "Hospital E2E Metropolitano",
    "Universidad Iberoamericana (UNIBE)",
  ]);
  await expect(page.locator("#profile-section-education")).toContainText("Diplomado en Ortodoncia Digital");
  await expect(page.locator("#profile-section-languages li")).toHaveText(["Español", "Inglés", "Alemán"]);
  // Saved as a full https URL (the API adds "www." for bare domains).
  await expect(page.locator(".profile-links").getByRole("link", { name: "Sitio web" })).toHaveAttribute(
    "href",
    /^https:\/\/(www\.)?clinica-e2e\.do\/?$/
  );

  const loc = page.locator("#profile-section-location");
  await loc.getByRole("combobox").selectOption({ label: "Consultorio E2E Puerto Plata — Puerto Plata" });
  await expect(loc.getByRole("heading", { name: "Consultorio E2E Puerto Plata" })).toBeVisible();
  await expect(loc).toContainText("Calle Duarte 10");
  expect(pageErrors).toEqual([]);
});
