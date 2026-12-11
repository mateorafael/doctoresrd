/**
 * E2E: doctor search.
 */
import { ACTIVE_DEMO_DOCTORS, DOCTORS, HIDDEN_DEMO_DOCTORS } from "../support/env";
import { expect, test } from "../support/fixtures";
import type { Page } from "@playwright/test";

/** Names on the result cards, in order. */
async function resultNames(page: Page): Promise<string[]> {
  const list = page.getByTestId("search-results-list");
  await expect(list).toBeVisible();
  // Card title minus the "Impulsado" badge.
  return list.locator(".doctor-card h3").evaluateAll((els) =>
    els.map((el) => (el.childNodes[0]?.textContent ?? "").trim())
  );
}

/** Runs a search from the homepage. */
async function search(page: Page) {
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Resultados" })).toBeVisible();
}

test.describe("Inicio y búsqueda", () => {
  test("el inicio muestra solo la tarjeta de búsqueda", async ({ page, pageErrors }) => {
    await page.goto("/");
    await expect(page.locator("form.filters")).toBeVisible();
    await expect(page.getByRole("button", { name: "Buscar", exact: true })).toBeVisible();
    await expect(page.locator(".search-results")).toHaveCount(0);
    await expect(page.getByTestId("search-results-list")).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test("búsqueda nacional sin ubicación: médicos activos, nunca el inactivo", async ({ page, pageErrors }) => {
    // No geolocation permission granted → the app falls back to the whole country.
    await page.goto("/");
    await search(page);
    await expect(page.getByRole("status").filter({ hasText: "todo el país" })).toBeVisible();
    const names = await resultNames(page);
    for (const d of ACTIVE_DEMO_DOCTORS) expect(names).toContain(d.name);
    for (const d of HIDDEN_DEMO_DOCTORS) expect(names).not.toContain(d.name);
    await expect(page.getByText(DOCTORS.andres.name)).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test("filtros: especialidad, idioma, género y nombre", async ({ page, pageErrors }) => {
    await page.goto("/");

    await page.getByRole("combobox", { name: /^Especialidad/ }).selectOption({ label: "Pediatría" });
    await search(page);
    expect(await resultNames(page)).toEqual([DOCTORS.ana.name]);

    await page.getByRole("button", { name: "Limpiar" }).click();
    const lang = page.locator("#search-language");
    await lang.click();
    await lang.fill("portu");
    await page.getByRole("option", { name: /Portugués/ }).click();
    await search(page);
    expect(await resultNames(page)).toEqual([DOCTORS.ana.name]);

    await page.getByRole("button", { name: "Limpiar" }).click();
    await page.getByRole("combobox", { name: /^Género/ }).selectOption("male");
    await search(page);
    const male = await resultNames(page);
    expect(male).toContain(DOCTORS.luis.name);
    for (const d of [DOCTORS.maria, DOCTORS.ana, DOCTORS.elena]) expect(male).not.toContain(d.name);

    await page.getByRole("button", { name: "Limpiar" }).click();
    await page.getByLabel("Nombre del médico").fill("Elena");
    await search(page);
    expect(await resultNames(page)).toEqual([DOCTORS.elena.name]);
    expect(pageErrors).toEqual([]);
  });

  test("búsqueda por radio con ubicación simulada (Santiago, 5 km)", async ({ page, context, pageErrors }) => {
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 19.4517, longitude: -70.697 }); // Santiago de los Caballeros
    await page.goto("/");
    await page.getByRole("combobox", { name: "Cerca de ti" }).selectOption("5");
    await search(page);
    await expect(page.getByRole("status").filter({ hasText: "Usando tu ubicación" })).toBeVisible();
    expect(await resultNames(page)).toEqual([DOCTORS.luis.name]);

    // Same place, no distance limit → the rest of the country comes back.
    await page.getByRole("combobox", { name: "Cerca de ti" }).selectOption("0");
    await search(page);
    const all = await resultNames(page);
    for (const d of ACTIVE_DEMO_DOCTORS) expect(all).toContain(d.name);
    expect(all).not.toContain(DOCTORS.andres.name);
    expect(pageErrors).toEqual([]);
  });
});
