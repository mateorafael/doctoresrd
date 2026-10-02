import { DOCTORS } from "../support/env";
import { expect, test } from "../support/fixtures";

test.describe("Perfil público", () => {
  test("muestra formación, idiomas, consultorios, etiquetas con color y sello verificado", async ({ page, pageErrors }) => {
    await page.goto(`/doctors/${DOCTORS.maria.id}`);
    await expect(page.getByRole("heading", { level: 1, name: DOCTORS.maria.name })).toBeVisible();

    // Formación (structured education, in order).
    const edu = page.locator("#profile-section-education");
    await expect(edu.getByRole("heading", { name: "Formación" })).toBeVisible();
    await expect(edu.locator(".li-edu-institution")).toHaveText([
      "Universidad Autónoma de Santo Domingo (UASD)",
      "Hospital Mount Sinai, Nueva York",
    ]);
    await expect(edu.getByText("2000 – 2006")).toBeVisible();

    // Idiomas.
    const langs = page.locator("#profile-section-languages li");
    await expect(langs).toHaveText(["Español", "Inglés"]);

    // Consultorios: both locations, switching shows the other address.
    const loc = page.locator("#profile-section-location");
    await expect(loc.getByRole("heading", { name: "Clínica del Corazón" })).toBeVisible();
    await loc.getByRole("combobox").selectOption({ label: "Centro Médico Piantini — Santo Domingo" });
    await expect(loc.getByRole("heading", { name: "Centro Médico Piantini" })).toBeVisible();

    // Featured tags (≥5 reviews) each with their own color.
    const featured = page.locator(".featured-tag-list .review-tag");
    await expect(featured.first()).toBeVisible();
    const recomendado = page.locator('.featured-tag-list .review-tag[data-tag="recomendado"]');
    await expect(recomendado).toHaveAttribute("data-color", "rose");
    await expect(recomendado).toHaveCSS("background-color", "rgb(255, 228, 230)");
    const puntualidad = page.locator('.featured-tag-list .review-tag[data-tag="puntualidad"]');
    await expect(puntualidad).toHaveAttribute("data-color", "blue");
    await expect(puntualidad).toHaveCSS("background-color", "rgb(219, 234, 254)");

    // Verified seal: hover shows the tooltip.
    const seal = page.getByRole("button", { name: "Exequátur verificado" });
    await expect(seal).toBeVisible();
    await seal.hover();
    const tip = page.getByRole("tooltip");
    await expect(tip).toHaveText("Este usuario ha verificado su exequátur");
    await expect(tip).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test("médico sin plan activo muestra «Perfil no disponible»", async ({ page, pageErrors }) => {
    await page.goto(`/doctors/${DOCTORS.andres.id}`);
    await expect(page.getByTestId("profile-unavailable")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Perfil no disponible" })).toBeVisible();
    await expect(page.getByText(DOCTORS.andres.name)).toHaveCount(0);

    // Booking URL too.
    await page.goto(`/doctors/${DOCTORS.andres.id}/book`);
    await expect(page.getByTestId("profile-unavailable")).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
});
