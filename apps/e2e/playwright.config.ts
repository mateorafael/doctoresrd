/**
 * Playwright config for the end-to-end suite (starts local API and web servers).
 */
import { defineConfig } from "@playwright/test";
import { API_PORT, API_URL, WEB_PORT, WEB_URL } from "./support/env";

/**
 * DoctoresRD end-to-end test pack.
 *
 * Starts the API (in-memory fake data — or Postgres when E2E_DATABASE_URL is set —
 * fake billing, no email/Stripe/Google) and
 * a production build of the web app (vite preview) on local ports, then runs:
 *   - project "flows":  tests/*.spec.ts (core user journeys)
 *   - project "mobile": the existing check:mobile overflow script (360…1280px)
 *
 * Needs `npm run build` first (API dist + shared). Uses the installed Google
 * Chrome by default (E2E_CHROME_CHANNEL="" → Playwright's bundled Chromium).
 */
const CI = Boolean(process.env.CI);
/**
 * Database mode (Step 16): E2E_DATABASE_URL = a migrated Postgres seeded with
 * `SEED_DEMO=true node ../api/dist/scripts/seed.js`. The API then runs with
 * USE_FAKE_DATA=false and the same demo data lives in Postgres.
 */
const DB_URL = process.env.E2E_DATABASE_URL?.trim() || "";
const channel = process.env.E2E_CHROME_CHANNEL ?? "chrome";

export default defineConfig({
  testDir: "./tests",
  globalSetup: "./support/global-setup.ts",
  outputDir: "./test-results",
  // One worker: every test talks to the same in-memory API, and the pack is small.
  workers: 1,
  fullyParallel: false,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: CI
    ? [["list"], ["html", { open: "never", outputFolder: "playwright-report" }], ["github"]]
    : [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: {
    baseURL: WEB_URL,
    locale: "es-DO",
    timezoneId: "America/Santo_Domingo",
    actionTimeout: 15_000,
    navigationTimeout: 20_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
    ...(channel ? { channel } : {}),
  },
  projects: [
    { name: "flows", testIgnore: /mobile-layout\.spec\.ts/ },
    { name: "mobile", testMatch: /mobile-layout\.spec\.ts/, timeout: 8 * 60_000 },
  ],
  webServer: [
    {
      name: "api",
      command: "node ../api/dist/index.js",
      // /health answers 200 while the DB-mode API is still loading; /specialties is 503 until ready.
      url: DB_URL ? `${API_URL}/specialties` : `${API_URL}/health`,
      reuseExistingServer: !CI,
      timeout: 60_000,
      stdout: "ignore",
      stderr: "pipe",
      env: {
        PORT: String(API_PORT),
        NODE_ENV: "test",
        USE_FAKE_DATA: DB_URL ? "false" : "true",
        BILLING_MODE: "fake",
        // These flows exercise the paid plan (billing code kept behind the free flag).
        FREE_MODE: "0",
        FRONTEND_URL: WEB_URL,
        CORS_ORIGINS: `${WEB_URL},http://localhost:${WEB_PORT}`,
        JWT_SECRET: "e2e-only-not-a-secret",
        // One browser on 127.0.0.1 plays every patient/doctor: scale the per-IP limits.
        RATE_LIMIT_MULTIPLIER: "50",
        // Deterministic and offline: the short built-in CIE-10 list (the OPS list is read at runtime in production).
        CIE10_REMOTE: "0",
        LOG_LEVEL: "warn",
        LOG_PRETTY: "0",
        // Make sure nothing real is configured, even if a local .env exists.
        STRIPE_SECRET_KEY: "",
        STRIPE_WEBHOOK_SECRET: "",
        RESEND_API_KEY: "",
        MAIL_FROM: "",
        GOOGLE_CLIENT_ID: "",
        GOOGLE_CLIENT_SECRET: "",
        DATABASE_URL: DB_URL,
        GIT_COMMIT_SHA: process.env.GITHUB_SHA ?? "e2e-local",
      },
    },
    {
      name: "web",
      // Own build dir so the regular dist/ (pointing at another API) is untouched.
      // Prerendered like production (scripts/prerender.mjs); preview routing mirrors vercel.json.
      command: `npx vite build --outDir dist-e2e --emptyOutDir --logLevel warn && node scripts/prerender.mjs --outDir dist-e2e && npx vite preview --outDir dist-e2e --host 127.0.0.1 --port ${WEB_PORT} --strictPort`,
      cwd: "../web",
      url: WEB_URL,
      reuseExistingServer: !CI,
      timeout: 120_000,
      stdout: "ignore",
      stderr: "pipe",
      env: { VITE_API_URL: API_URL, VITE_FREE_MODE: "false" },
    },
  ],
});
