/** DEMO_MODE guards: the demo copy can never email, bill, call DGII or be indexed. */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, afterEach, before, describe, it } from "node:test";
import { createApp } from "../app";
import { demoModeProblems, isDemoMode, DEMO_FORBIDDEN_ENV } from "../config/demoMode";
import { isFreeMode } from "../services/freeMode";
import { billingProvider } from "../services/billingProvider";
import { azulBillingEnabled } from "../azul/service";
import { sendMail, setMailHttpClient, resetMailHttpClient } from "../services/mail";
import { isCalendarFakeMode, isGoogleConfigured } from "../services/googleCalendar";
import { DgiiFiscalProvider } from "../facturacion/fiscal/dgii/client";
import { hpCall } from "../handypay/client";
import { backupConfigured } from "../services/backup";
import { downloadPadron } from "../dgii/padron";

const SAVED = { ...process.env };
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in SAVED)) delete process.env[k];
  Object.assign(process.env, SAVED);
  resetMailHttpClient();
});

describe("DEMO_MODE flag and startup checks", () => {
  it("is off by default and parses truthy values", () => {
    assert.equal(isDemoMode({}), false);
    assert.equal(isDemoMode({ DEMO_MODE: "1" }), true);
    assert.equal(isDemoMode({ DEMO_MODE: "true" }), true);
    assert.equal(isDemoMode({ DEMO_MODE: "0" }), false);
  });
  it("a clean demo env has no problems; outside demo nothing is checked", () => {
    assert.deepEqual(demoModeProblems({ DEMO_MODE: "1", FRONTEND_URL: "https://demo.doctoresrd.com", CORS_ORIGINS: "https://demo.doctoresrd.com", PUBLIC_API_URL: "https://demo-api.doctoresrd.com" }), []);
    assert.deepEqual(demoModeProblems({ RESEND_API_KEY: "x" }), []);
  });
  it("refuses real secrets, payment modes, FREE_MODE off and production URLs", () => {
    for (const k of DEMO_FORBIDDEN_ENV) assert.ok(demoModeProblems({ DEMO_MODE: "1", [k]: "x" }).some((p) => p.startsWith(k)), k);
    assert.ok(demoModeProblems({ DEMO_MODE: "1", BILLING_MODE: "handypay" }).length);
    assert.ok(demoModeProblems({ DEMO_MODE: "1", BILLING_MODE: "azul" }).length);
    assert.ok(demoModeProblems({ DEMO_MODE: "1", FREE_MODE: "off" }).length);
    assert.ok(demoModeProblems({ DEMO_MODE: "1", FRONTEND_URL: "https://www.doctoresrd.com" }).length);
    assert.ok(demoModeProblems({ DEMO_MODE: "1", CORS_ORIGINS: "https://demo.doctoresrd.com,https://doctoresrd.com" }).length);
    assert.ok(demoModeProblems({ DEMO_MODE: "1", PUBLIC_API_URL: "https://api.doctoresrd.com" }).length);
    assert.ok(demoModeProblems({ DEMO_MODE: "1", AUTH_COOKIE_DOMAIN: ".doctoresrd.com" }).length);
    assert.deepEqual(demoModeProblems({ DEMO_MODE: "1", AUTH_COOKIE_DOMAIN: "demo.doctoresrd.com" }), []);
  });
});

describe("DEMO_MODE hard guards (even with real keys present)", () => {
  it("FREE_MODE and billing providers", () => {
    process.env.DEMO_MODE = "1";
    process.env.FREE_MODE = "0";
    process.env.BILLING_MODE = "handypay";
    assert.equal(isFreeMode(), true);
    assert.equal(billingProvider(), null);
    assert.equal(azulBillingEnabled(), false);
  });
  it("mail is never sent", async () => {
    process.env.DEMO_MODE = "1";
    process.env.RESEND_API_KEY = "re_fake";
    process.env.MAIL_FROM = "x <x@example.com>";
    let calls = 0;
    setMailHttpClient({ fetch: (async () => { calls++; return new Response("{}", { status: 200 }); }) as typeof fetch });
    const r = await sendMail({ to: "a@b.co", subject: "s", text: "t" });
    assert.deepEqual(r, { sent: false, reason: "not_configured" });
    assert.equal(calls, 0);
  });
  it("Google Calendar is always simulated and backups are off", () => {
    process.env.DEMO_MODE = "1";
    process.env.GOOGLE_CLIENT_ID = "a";
    process.env.GOOGLE_CLIENT_SECRET = "b";
    process.env.GOOGLE_CALENDAR_REDIRECT_URI = "https://x/cb";
    process.env.GOOGLE_CALENDAR_FAKE = "false";
    assert.equal(isGoogleConfigured(), false);
    assert.equal(isCalendarFakeMode(), true);
    process.env.DATABASE_URL = "postgres://x";
    process.env.BACKUP_ENCRYPTION_KEY = "k";
    process.env.BACKUP_LOCAL_DIR = "/tmp/x";
    assert.equal(backupConfigured(), false);
  });
  it("DGII, padrón and HandyPay calls are refused before any network", async () => {
    process.env.DEMO_MODE = "1";
    let net = 0;
    const fetchSpy: typeof fetch = (async () => { net++; return new Response("{}"); }) as typeof fetch;
    const p = new DgiiFiscalProvider({ origin: "desktop", ambiente: "testecf", fetch: fetchSpy });
    await assert.rejects(() => (p as unknown as { call(u: string): Promise<Response> }).call("https://ecf.dgii.gov.do/x"), /DGII_MODO_DEMO/);
    await assert.rejects(() => downloadPadron("https://dgii.gov.do/x.zip"), /DEMO_MODE/);
    await assert.rejects(() => hpCall({ method: "GET", path: "/x" }, { apiKey: "hp_test_x", apiBase: "https://api.handypay.me/api/v1" } as never), /demo|HandyPay/i);
    assert.equal(net, 0);
  });
});

describe("DEMO_MODE over HTTP", () => {
  let server: Server;
  let base = "";
  before(async () => {
    process.env.DEMO_MODE = "1";
    server = createApp().listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  after(() => server.close());
  it("every response is noindex; robots.txt disallows everything; /health says demo", async () => {
    const r = await fetch(`${base}/robots.txt`);
    assert.equal(r.status, 200);
    assert.match(await r.text(), /Disallow: \//);
    assert.match(r.headers.get("x-robots-tag") ?? "", /noindex/);
    const h = await fetch(`${base}/health`);
    assert.match(h.headers.get("x-robots-tag") ?? "", /noindex/);
    const body = (await h.json()) as { demoMode?: boolean; freeMode: boolean };
    assert.equal(body.demoMode, true);
    assert.equal(body.freeMode, true);
    const nf = await fetch(`${base}/nope`);
    assert.match(nf.headers.get("x-robots-tag") ?? "", /noindex/);
  });
});
