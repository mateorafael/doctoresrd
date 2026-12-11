/**
 * E2E: the login card stays centered.
 */
import { expect, test } from "../support/fixtures";

/** The login block sits vertically centered between header and footer at desktop, tablet and phone. */
const SIZES = [
  { w: 1280, h: 800 },
  { w: 768, h: 1024 },
  { w: 390, h: 844 },
];

/** Left and right gaps around the card. */
async function gaps(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const main = document.querySelector("main.site-main")!.getBoundingClientRect();
    const block = document.querySelector(".login-page")!;
    const kids = Array.from(block.children).map((c) => c.getBoundingClientRect());
    const top = Math.min(...kids.map((r) => r.top));
    const bottom = Math.max(...kids.map((r) => r.bottom));
    const cs = getComputedStyle(document.querySelector("main.site-main")!);
    return {
      above: top - main.top - parseFloat(cs.paddingTop),
      below: main.bottom - bottom - parseFloat(cs.paddingBottom),
      mainH: main.height,
      overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });
}

for (const { w, h } of SIZES) {
  test(`login: bloque centrado verticalmente a ${w}px (selector y formulario)`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.goto("/login");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    for (const url of ["/login", "/login?tipo=farmacia"]) {
      await page.goto(url);
      await expect(page.locator(".login-page")).toBeVisible();
      const g = await gaps(page);
      expect(g.overflowX).toBe(false);
      // Free space is split evenly (within the small intentional upward bias).
      expect(g.above).toBeGreaterThanOrEqual(-1);
      expect(g.below).toBeGreaterThanOrEqual(-1);
      // When the block is taller than the viewport (4 stacked cards on a phone) there is no free space to split.
      if (g.above + g.below > 40) {
        expect(g.above, `${url} above=${g.above} below=${g.below}`).toBeGreaterThan(8);
        expect(g.above).toBeGreaterThan(g.below * 0.4);
        expect(g.above).toBeLessThanOrEqual(g.below + 4);
      }
    }
  });
}

test("login: al expandirse el formulario (registro) el bloque crece sin recortarse", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 500 }); // short viewport ~ keyboard open
  await page.goto("/login?tipo=farmacia");
  const before = await gaps(page);
  await page.getByRole("button", { name: /Crear cuenta|Registrarse|Regístrate/i }).first().click();
  const after = await gaps(page);
  expect(after.mainH).toBeGreaterThanOrEqual(before.mainH);
  expect(after.above).toBeGreaterThanOrEqual(-1);
  expect(after.below).toBeGreaterThanOrEqual(-1);
  expect(after.overflowX).toBe(false);
  await expect(page.locator(".login-page form button[type=submit]")).toBeVisible();
});
