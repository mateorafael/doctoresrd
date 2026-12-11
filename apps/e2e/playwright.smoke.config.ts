/**
 * Playwright config for read-only smoke tests against production.
 */
import { defineConfig, devices } from "@playwright/test";

/**
 * Production smoke test: READ-ONLY checks against the live site. No local servers.
 * It never logs in, books, pays or writes anything.
 *
 *   npm run smoke -w @doctoresrd/e2e
 *   SMOKE_WEB_URL=https://preview.example SMOKE_API_URL=https://api.example npm run smoke -w @doctoresrd/e2e
 */
const CI = !!process.env.CI;
const channel = process.env.E2E_CHROME_CHANNEL ?? "chrome";

export default defineConfig({
  testDir: "./smoke",
  outputDir: "./test-results-smoke",
  fullyParallel: false,
  workers: 1,
  retries: CI ? 1 : 0,
  timeout: 60_000,
  reporter: CI
    ? [["list"], ["github"], ["html", { outputFolder: "playwright-report-smoke", open: "never" }]]
    : [["list"]],
  use: {
    baseURL: (process.env.SMOKE_WEB_URL || "https://www.doctoresrd.com").replace(/\/$/, ""),
    ...devices["Desktop Chrome"],
    ...(channel ? { channel } : {}),
    locale: "es-DO",
    timezoneId: "America/Santo_Domingo",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
});
