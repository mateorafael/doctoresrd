/**
 * E2E: titles, meta tags, sitemap and landing pages.
 */
import { DOCTORS } from "../support/env";
import { expect, test } from "../support/fixtures";

/**
 * SEO: prerendered public pages (real HTML without JavaScript), metadata, JSON-LD,
 * sitemap / robots, and clean doctor-profile URLs. The web build used by the suite is
 * prerendered (scripts/prerender.mjs) and `vite preview` mirrors vercel.json routing.
 */

function jsonLd(html: string): Record<string, unknown>[] {
  return [...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map((m) =>
    JSON.parse(m[1])
  );
}

test.describe("SEO", () => {
  test("specialty page is real HTML without JS: title, H1, canonical, JSON-LD", async ({ request }) => {
    const res = await request.get("/especialidades/neurologia");
    expect(res.status()).toBe(200);
    const html = await res.text();
    expect(html).toContain('<html lang="es-DO">');
    expect(html).toContain("<title>Neurólogos en República Dominicana – Cita en línea | DoctoresRD</title>");
    expect(html).toMatch(/<h1>Neurólogos en República Dominicana<\/h1>/);
    expect(html).toContain('rel="canonical" href="https://www.doctoresrd.com/especialidades/neurologia"');
    expect(html).toMatch(/<meta data-seo name="description" content="[^"]{60,160}"/);
    expect(html).toContain('property="og:image" content="https://www.doctoresrd.com/og-image.jpg"');
    expect(html).toContain("neurólogo cerca de mí");
    const types = jsonLd(html).map((b) => b["@type"]);
    expect(types).toEqual(expect.arrayContaining(["MedicalWebPage", "BreadcrumbList", "FAQPage"]));
  });

  test("home HTML is just the search card (no SEO block) and carries WebSite + Organization", async ({ request }) => {
    const html = await (await request.get("/")).text();
    expect(html).not.toContain("Busca doctor en República Dominicana y agenda tu cita en línea");
    expect(html).not.toContain("Preguntas frecuentes");
    expect(html.match(/href="\/especialidades\/[a-z-]+"/g) ?? []).toHaveLength(0);
    expect(html).toContain('href="/especialidades"');
    const types = jsonLd(html).map((b) => b["@type"]);
    expect(types).toEqual(["Organization", "WebSite"]);
  });

  test("sitemap index, pages sitemap and robots.txt", async ({ request }) => {
    const index = await (await request.get("/sitemap.xml")).text();
    expect(index).toContain("<loc>https://www.doctoresrd.com/sitemap-pages.xml</loc>");
    expect(index).toContain("<loc>https://www.doctoresrd.com/sitemap-doctores.xml</loc>");
    const pages = await (await request.get("/sitemap-pages.xml")).text();
    expect(pages).toContain("<loc>https://www.doctoresrd.com/especialidades/pediatria</loc>");
    expect(pages).toContain("<loc>https://www.doctoresrd.com/</loc>");
    const robots = await (await request.get("/robots.txt")).text();
    expect(robots).toContain("Disallow: /admin");
    expect(robots).toContain("Disallow: /paciente");
    expect(robots).toContain("Sitemap: https://www.doctoresrd.com/sitemap.xml");
  });

  test("private routes get the noindex shell", async ({ request }) => {
    for (const path of ["/login", "/doctor", "/paciente", "/admin"]) {
      const html = await (await request.get(path)).text();
      expect(html, path).toContain('name="robots" content="noindex,follow"');
      expect(html, path).not.toContain('rel="canonical"');
    }
  });

  test("specialty page lists live doctors and links to the clean profile URL", async ({ page, pageErrors }) => {
    await page.goto("/especialidades/cardiologia");
    const list = page.getByTestId("seo-doctor-list");
    await expect(list.getByRole("link", { name: DOCTORS.maria.name })).toBeVisible();
    await list.getByRole("link", { name: DOCTORS.maria.name }).click();
    await expect(page).toHaveURL(/\/doctores\/doc-1\/dra-maria-fernandez$/);
    await expect(page).toHaveTitle(/^Dra\. María Fernández – Cardióloga/);
    const ld = await page.locator('script[type="application/ld+json"]').allTextContents();
    expect(ld.map((t) => JSON.parse(t)["@type"])).toContain("Physician");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      "https://www.doctoresrd.com/doctores/doc-1/dra-maria-fernandez"
    );
    expect(pageErrors).toEqual([]);
  });

  test("old /doctors/:id links land on /doctores/:id/:slug", async ({ page }) => {
    await page.goto(`/doctors/${DOCTORS.maria.id}`);
    await expect(page).toHaveURL(/\/doctores\/doc-1\/dra-maria-fernandez$/);
    await expect(page.getByRole("heading", { level: 1, name: DOCTORS.maria.name })).toBeVisible();
  });

  test("city page without doctors is helpful but noindex", async ({ page }) => {
    await page.goto("/especialidades/neurologia/barahona");
    await expect(page.getByRole("heading", { level: 1, name: "Neurólogos en Barahona" })).toBeVisible();
    await expect(page.getByTestId("seo-empty")).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex,follow");
  });

  test("Santiago: featured specialty page is indexable even without doctors, and the hub links it", async ({ page }) => {
    await page.goto("/especialidades/neurologia/santiago");
    await expect(page.getByRole("heading", { level: 1, name: "Neurólogos en Santiago de los Caballeros" })).toBeVisible();
    await expect(page.getByTestId("seo-empty")).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /^index,follow/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://www.doctoresrd.com/especialidades/neurologia/santiago");
    await page.goto("/medicos/santiago");
    await expect(page.getByRole("heading", { level: 1, name: "Médicos y especialistas en Santiago de los Caballeros" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Neurólogos en Santiago de los Caballeros" })).toBeVisible();
  });

  test("?q= (WebSite SearchAction) runs the search on the home page", async ({ page }) => {
    await page.goto("/?q=Fern%C3%A1ndez");
    await expect(page.getByTestId("search-results-list")).toContainText(DOCTORS.maria.name);
  });
});
