#!/usr/bin/env node
/**
 * Mobile layout check (item 16): loads every page at phone widths in headless Chrome and fails
 * when the page scrolls sideways (document.scrollWidth > viewport width).
 *
 *   BASE_URL=http://localhost:5173 API_URL=http://localhost:3001 npm run check:mobile -w @doctoresrd/web
 *   BASE_URL=https://www.doctoresrd.com API_URL=https://<api> npm run check:mobile -w @doctoresrd/web
 *
 * Env:
 *   BASE_URL        web origin (default http://localhost:5173)
 *   API_URL         API origin, used only to find a doctor id (default http://localhost:3001)
 *   WIDTHS          comma list (default 360,375,390,414,768,1280)
 *   CHROME_PATH     Chrome/Chromium binary (default: playwright's bundled one, else /usr/bin/google-chrome)
 *   DOCTOR_EMAIL / DOCTOR_PASSWORD   demo doctor (default maria.fernandez@example.com / password123)
 *   ADMIN_USER / ADMIN_PASSWORD      admin (default admin / [REDACTED])
 *   BOOK=1          also submit a booking to check the confirmation page (creates a booking!)
 *   SCREENSHOTS=dir save a full-page PNG for every route/width into dir
 *   AUDIT=1         also list small tap targets (< 40px) and inputs under 16px on phone widths
 *   UI_LANG=en      run with the English UI (default: Spanish)
 *   OFFLINE=1       abort every request not going to BASE_URL/API_URL (map tiles, fonts…); used in CI
 * Exit code 1 when any route overflows at any width.
 */
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const BASE = (process.env.BASE_URL || "http://localhost:5173").replace(/\/$/, "");
const API = (process.env.API_URL || "http://localhost:3001").replace(/\/$/, "");
const WIDTHS = (process.env.WIDTHS || "360,375,390,414,768,1280")
  .split(",")
  .map((s) => Number(s.trim()))
  .filter(Boolean);
const DOCTOR_EMAIL = process.env.DOCTOR_EMAIL || "maria.fernandez@example.com";
const DOCTOR_PASSWORD = process.env.DOCTOR_PASSWORD || "password123";
const ADMIN_USER = process.env.ADMIN_USER || "admin";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "[REDACTED]";
const SHOTS = process.env.SCREENSHOTS || "";
const AUDIT = process.env.AUDIT === "1";
const BOOK = process.env.BOOK === "1";
const UI_LANG = process.env.UI_LANG === "en" ? "en" : "es";
const OFFLINE = process.env.OFFLINE === "1";
const ALLOWED_ORIGINS = [new URL(BASE).origin, new URL(API).origin];

function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  for (const p of ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"]) {
    if (existsSync(p)) return p;
  }
  return undefined; // playwright-managed browser, if installed
}

async function firstDoctorId() {
  if (process.env.DOCTOR_ID) return process.env.DOCTOR_ID;
  const res = await fetch(`${API}/doctors`);
  const body = await res.json();
  const list = Array.isArray(body) ? body : body.doctors ?? body.items ?? [];
  if (!list.length) throw new Error(`No doctors from ${API}/doctors`);
  return list[0].id;
}

/** Wait for fonts/async data to settle a little. */
async function settle(page) {
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(400);
}

async function loginVia(page, user, password) {
  await page.goto(`${BASE}/doctor`);
  await settle(page);
  await page.locator('input[autocomplete="username"]').fill(user);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('form button[type="submit"]').click();
  await settle(page);
}

async function clearStorage(page) {
  await page.goto(`${BASE}/`);
  await page.evaluate(() => {
    localStorage.removeItem("doctoresrd-doctor-token");
    localStorage.removeItem("doctoresrd-doctor");
    localStorage.removeItem("doctoresrd_admin_token");
  });
}

/** Scenarios: each gets a fresh page at a given width. */
function scenarios(doctorId) {
  return [
    { name: "home", run: async (p) => { await p.goto(`${BASE}/`); await settle(p); } },
    {
      name: "search-results",
      run: async (p) => {
        await p.goto(`${BASE}/`);
        await settle(p);
        await p.locator("form.filters button[type=submit]").click();
        await p.waitForSelector(".doctor-list, .status-empty, .status-error", { timeout: 15000 });
        await settle(p);
      },
    },
    {
      name: "search-language-open",
      run: async (p) => {
        await p.goto(`${BASE}/`);
        await settle(p);
        await p.locator("#search-language").click();
        await p.waitForTimeout(300);
      },
    },
    {
      name: "menu-open",
      phoneOnly: true,
      run: async (p) => {
        await p.goto(`${BASE}/`);
        await settle(p);
        const toggle = p.locator(".nav-toggle");
        if (await toggle.isVisible().catch(() => false)) await toggle.click();
        await p.waitForTimeout(300);
      },
    },
    { name: "doctor-profile", run: async (p) => { await p.goto(`${BASE}/doctors/${doctorId}`); await settle(p); } },
    { name: "booking", run: async (p) => { await p.goto(`${BASE}/doctors/${doctorId}/book`); await settle(p); } },
    { name: "privacy", run: async (p) => { await p.goto(`${BASE}/privacidad`); await settle(p); } },
    { name: "specialties", run: async (p) => { await p.goto(`${BASE}/especialidades`); await settle(p); } },
    { name: "specialty", run: async (p) => { await p.goto(`${BASE}/especialidades/cardiologia`); await settle(p); } },
    { name: "specialty-city", run: async (p) => { await p.goto(`${BASE}/especialidades/medicina-fisica-rehabilitacion/san-francisco-de-macoris`); await settle(p); } },
    {
      name: "booking-form",
      run: async (p) => {
        await p.goto(`${BASE}/doctors/${doctorId}/book`);
        await settle(p);
        // Find a week with an open slot (up to 4 weeks ahead).
        for (let i = 0; i < 4; i++) {
          const open = p.locator("button.schedule-cell--open:not([disabled]):visible").first();
          if (await open.count()) {
            await open.click();
            break;
          }
          // The public grid may have no "next week" control or no open slots (demo slots are dated): still check the page.
          const next = p.locator(".schedule-next-week").first();
          if (!(await next.isVisible().catch(() => false))) break;
          await next.click({ timeout: 5000 }).catch(() => {});
          await settle(p);
        }
        await p.waitForTimeout(300);
        if (BOOK && (await p.locator("form.stack-form").count())) {
          await p.locator('input[autocomplete="name"]').fill("Prueba Móvil");
          await p.locator('input[type="tel"]').fill("8095550000");
          await p.locator('input[type="email"]').fill("mobile-check@example.com");
          await p.locator("form.stack-form button[type=submit]").click();
          await p.waitForSelector(".success-card", { timeout: 15000 }).catch(() => {});
          await settle(p);
        }
      },
    },
    {
      name: "doctor-login",
      run: async (p) => { await clearStorage(p); await p.goto(`${BASE}/doctor`); await settle(p); },
    },
    {
      name: "doctor-signup",
      run: async (p) => {
        await clearStorage(p);
        await p.goto(`${BASE}/doctor`);
        await settle(p);
        await p.locator("form.stack-form button.btn-secondary").click();
        await p.waitForTimeout(200);
      },
    },
    {
      name: "doctor-area",
      run: async (p) => { await loginVia(p, DOCTOR_EMAIL, DOCTOR_PASSWORD); await p.waitForSelector("#doctor-schedule", { timeout: 15000 }); await settle(p); },
    },
    {
      name: "doctor-area-report-dialog",
      run: async (p) => {
        await loginVia(p, DOCTOR_EMAIL, DOCTOR_PASSWORD);
        await p.waitForSelector("#doctor-schedule", { timeout: 15000 });
        await p.locator(".page-head-actions .report-problem-link").first().click();
        await p.waitForSelector(".report-dialog", { timeout: 5000 });
        await p.waitForTimeout(300);
      },
    },
    {
      name: "footer-report-dialog",
      run: async (p) => {
        await p.goto(`${BASE}/`);
        await settle(p);
        // On phones the footer columns are collapsed accordions: open "Plataforma" before clicking the link.
        const link = p.locator(".site-footer .report-problem-link");
        if (!(await link.isVisible().catch(() => false))) {
          await p.locator(".site-footer__toggle").first().click({ timeout: 5000 }).catch(() => {});
        }
        await link.click({ timeout: 10000 });
        await p.waitForSelector(".report-dialog", { timeout: 5000 });
        await p.waitForTimeout(300);
      },
    },
    {
      name: "admin-users",
      run: async (p) => {
        await loginVia(p, ADMIN_USER, ADMIN_PASSWORD);
        await p.waitForURL(/\/admin/, { timeout: 15000 });
        await settle(p);
      },
    },
    {
      name: "admin-reports",
      run: async (p) => {
        await loginVia(p, ADMIN_USER, ADMIN_PASSWORD);
        await p.waitForURL(/\/admin/, { timeout: 15000 });
        await settle(p);
        await p.locator(".admin-tab").nth(1).click();
        await settle(p);
      },
    },
    {
      name: "admin-log",
      run: async (p) => {
        await loginVia(p, ADMIN_USER, ADMIN_PASSWORD);
        await p.waitForURL(/\/admin/, { timeout: 15000 });
        await settle(p);
        await p.locator(".admin-tab").nth(2).click();
        await settle(p);
        // Expand the newest event to check the details box (request id, JSON) fits too.
        await p.locator(".event-row__head").first().click({ timeout: 3000 }).catch(() => {}); // no events on a fresh API
        await p.waitForTimeout(200);
      },
    },
    {
      name: "admin-doctor-detail",
      run: async (p) => {
        await loginVia(p, ADMIN_USER, ADMIN_PASSWORD);
        await p.waitForURL(/\/admin/, { timeout: 15000 });
        await settle(p);
        await p.locator(".admin-table button, .admin-card button").first().click();
        await settle(p);
      },
    },
  ];
}

async function measure(page, vw) {
  return page.evaluate((vw) => {
    const doc = document.documentElement;
    const scrollWidth = Math.max(doc.scrollWidth, document.body.scrollWidth);
    // Elements sticking out past the viewport that aren't inside their own scroll container.
    const offenders = [];
    const clipped = (el) => {
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const ox = getComputedStyle(a).overflowX;
        if (ox === "auto" || ox === "scroll" || ox === "hidden" || ox === "clip") return true;
      }
      return false;
    };
    for (const el of document.body.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const style = getComputedStyle(el);
      if (style.position === "fixed" || style.visibility === "hidden") continue;
      if (r.right > vw + 1 || r.left < -1) {
        if (clipped(el)) continue;
        const id = el.id ? `#${el.id}` : "";
        const cls = typeof el.className === "string" && el.className ? `.${el.className.trim().split(/\s+/).join(".")}` : "";
        offenders.push(`${el.tagName.toLowerCase()}${id}${cls} [${Math.round(r.left)}..${Math.round(r.right)}]`);
      }
    }
    return { scrollWidth, innerWidth: window.innerWidth, offenders: offenders.slice(0, 8) };
  }, vw);
}

async function audit(page) {
  return page.evaluate(() => {
    const small = [];
    const tinyInputs = [];
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && !el.closest(".visually-hidden, .report-hp");
    };
    for (const el of document.querySelectorAll("button, a.btn, select, input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=file])")) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.height < 40) small.push(`${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]} "${(el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 24)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    for (const el of document.querySelectorAll("input, select, textarea")) {
      if (!visible(el)) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < 16) tinyInputs.push(`${el.tagName.toLowerCase()}[${el.getAttribute("type") || ""}] ${fs}px`);
    }
    return { small: [...new Set(small)].slice(0, 15), tinyInputs: [...new Set(tinyInputs)].slice(0, 10) };
  });
}

async function main() {
  const doctorId = await firstDoctorId();
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  const results = [];
  let failed = 0;
  for (const sc of scenarios(doctorId)) {
    for (const w of WIDTHS) {
      const phone = w < 600;
      if (sc.phoneOnly && !phone) continue;
      const ctx = await browser.newContext({
        viewport: { width: w, height: phone ? 800 : 900 },
        deviceScaleFactor: phone ? 2 : 1,
        isMobile: phone,
        hasTouch: phone,
        locale: "es-DO",
      });
      await ctx.addInitScript((lang) => {
        try {
          localStorage.setItem("doctoresrd-lang", lang);
        } catch {
          /* storage unavailable */
        }
      }, UI_LANG);
      if (OFFLINE) {
        await ctx.route("**/*", (route) => {
          const url = route.request().url();
          if (url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
          let origin = "";
          try {
            origin = new URL(url).origin;
          } catch {
            /* unparsable url */
          }
          return ALLOWED_ORIGINS.includes(origin) ? route.continue() : route.abort();
        });
      }
      const page = await ctx.newPage();
      let row;
      try {
        await sc.run(page);
        const m = await measure(page, w);
        const ok = m.scrollWidth <= w;
        row = { route: sc.name, width: w, ok, scrollWidth: m.scrollWidth, offenders: ok ? [] : m.offenders, url: page.url() };
        if (AUDIT && phone) row.audit = await audit(page);
        if (SHOTS) await page.screenshot({ path: join(SHOTS, `${sc.name}-${w}.png`), fullPage: true });
      } catch (e) {
        row = { route: sc.name, width: w, ok: false, error: String(e.message || e).split("\n")[0] };
      }
      if (!row.ok) failed++;
      results.push(row);
      const status = row.error ? `ERROR ${row.error}` : row.ok ? "ok" : `OVERFLOW scrollWidth=${row.scrollWidth}`;
      console.log(`${row.ok ? "✔" : "✘"} ${sc.name.padEnd(26)} ${String(w).padStart(4)}px  ${status}`);
      for (const o of row.offenders ?? []) console.log(`      ↳ ${o}`);
      if (row.audit) {
        for (const s of row.audit.small) console.log(`      · small target: ${s}`);
        for (const s of row.audit.tinyInputs) console.log(`      · input font: ${s}`);
      }
      await ctx.close();
    }
  }
  await browser.close();
  console.log(`\n${results.length - failed}/${results.length} passed (${BASE})`);
  if (process.env.JSON_OUT) {
    const { writeFileSync } = await import("node:fs");
    writeFileSync(process.env.JSON_OUT, JSON.stringify(results, null, 2));
  }
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
