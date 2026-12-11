/**
 * E2E: mobile layout has no horizontal overflow.
 */
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { test, expect } from "@playwright/test";
import { ADMIN_PASSWORD, API_URL, WEB_URL } from "../support/env";

/**
 * Runs the existing mobile overflow check (apps/web/scripts/mobile-overflow-check.mjs)
 * against the local stack: every page at 360/375/390/414/768/1280px must not scroll
 * sideways. Read-only (BOOK is never set here).
 */
// eslint-disable-next-line no-empty-pattern -- Playwright needs the fixtures object
test("check:mobile — ninguna página se desborda a lo ancho (360–1280px)", async ({}, testInfo) => {
  const script = resolve(__dirname, "../../web/scripts/mobile-overflow-check.mjs");
  const jsonOut = testInfo.outputPath("mobile-results.json");
  const { code, output } = await new Promise<{ code: number | null; output: string }>((done) => {
    const child = spawn(process.execPath, [script], {
      env: {
        ...process.env,
        BASE_URL: WEB_URL,
        API_URL,
        ADMIN_PASSWORD,
        JSON_OUT: jsonOut,
        BOOK: "",
        OFFLINE: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout.on("data", (d) => {
      out += d;
      process.stdout.write(d);
    });
    child.stderr.on("data", (d) => {
      out += d;
      process.stderr.write(d);
    });
    child.on("close", (c) => done({ code: c, output: out }));
  });
  await testInfo.attach("check-mobile.txt", { body: output, contentType: "text/plain" });
  expect(output).toMatch(/passed \(/);
  expect(code, "check:mobile exit code (see attached output for ✘ lines)").toBe(0);
});
