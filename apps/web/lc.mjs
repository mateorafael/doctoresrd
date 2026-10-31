import { chromium } from "playwright";
const b = await chromium.launch(); const p = await b.newPage();
for (let i = 0; i < 12; i++) {
  await p.goto("https://www.doctoresrd.com/doctor?x=" + Date.now(), { waitUntil: "networkidle" });
  const f = await p.locator('[data-testid="footer-business"]').innerText();
  if (!f.includes("persona física")) break;
  await p.waitForTimeout(20000);
}
console.log("FOOTER:", JSON.stringify(await p.locator('[data-testid="footer-business"]').innerText()));
const btn = p.getByText("¿Nuevo? Regístrate"); if (await btn.count()) await btn.first().click();
await p.waitForTimeout(1500);
console.log("TERMS:", JSON.stringify(await p.locator('[data-testid="terms-checkbox"]').allInnerTexts()));
await p.screenshot({ path: "/workspace/footer/live-terms-footer.png", fullPage: true });
await p.goto("https://www.doctoresrd.com/contacto", { waitUntil: "networkidle" });
const c = await p.locator("main").innerText();
console.log("CONTACTO:", ["persona física","Los Jardines","contacto@doctoresrd.com"].map(x=>x+"="+c.includes(x)).join(" "), /\d{3}-\d{3}-\d{4}/.test(c));
await b.close();
