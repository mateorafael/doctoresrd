import assert from "node:assert/strict";
import { describe, it, beforeEach, after } from "node:test";
import type { Server } from "node:http";
import express from "express";
import {
  PROBLEM_REPORT_TYPES,
  REPORT_DESCRIPTION_MAX_LENGTH,
  validateProblemReport,
} from "@doctoresrd/shared";
import { signToken } from "../middleware/auth";
import { adminRouter } from "../routes/admin";
import { reportsRouter, REPORT_SUCCESS_MESSAGE } from "../routes/reports";
import { problemReports, resetProblemReportsForTests } from "../data/reportStore";
import {
  DEFAULT_REPORTS_TO,
  REPORTS_PER_IP_PER_HOUR,
  buildProblemReportEmail,
  getReportsRecipient,
  reportRateLimiter,
} from "../services/problemReports";
import { SlidingWindowRateLimiter } from "../services/rateLimit";
import {
  RESEND_API_URL,
  resetMailHttpClient,
  setMailHttpClient,
} from "../services/mail";

type Captured = { url: string; body: any };

function mockResend(mode: "ok" | "http_error" | "throw" = "ok"): Captured[] {
  const calls: Captured[] = [];
  setMailHttpClient({
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")) });
      if (mode === "throw") throw new TypeError("network down");
      return new Response(
        JSON.stringify(mode === "ok" ? { id: "email-1" } : { name: "internal_server_error" }),
        { status: mode === "ok" ? 200 : 500, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch,
  });
  return calls;
}

const envKeys = ["RESEND_API_KEY", "MAIL_FROM", "MAIL_REPLY_TO", "REPORTS_TO"] as const;
const prevEnv: Record<string, string | undefined> = {};
for (const k of envKeys) prevEnv[k] = process.env[k];

function configureMail(): void {
  process.env.RESEND_API_KEY = "re_test_key";
  process.env.MAIL_FROM = "DoctoresRD <reportes@doctoresrd.com>";
}

async function withApp(run: (base: string) => Promise<void>): Promise<void> {
  const app = express();
  // Same as createApp(): one trusted proxy, so X-Forwarded-For simulates client IPs.
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use("/reports", reportsRouter);
  app.use("/admin", adminRouter);
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  try {
    await run(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

let ipCounter = 0;
/** Fresh client IP per test so the per-IP limiter doesn't leak across tests. */
function freshIp(): string {
  ipCounter += 1;
  return `203.0.113.${ipCounter}`;
}

async function post(
  base: string,
  body: Record<string, unknown>,
  opts: { ip?: string; token?: string } = {}
): Promise<{ status: number; json: any; headers: Headers }> {
  const res = await fetch(`${base}/reports`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Forwarded-For": opts.ip ?? freshIp(),
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json(), headers: res.headers };
}

const valid = {
  type: "appointment",
  description: "No puedo reservar la cita del martes, el botón no responde.",
  contactEmail: "paciente@example.com",
  pageUrl: "https://www.doctoresrd.com/doctors/doc-1/book",
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)",
};

const adminToken = () => signToken({ sub: "admin-1", role: "admin", email: "admin" });
const doctorToken = () => signToken({ sub: "doc-1", role: "doctor", email: "doc-1@example.com" });

describe("problem report validation (shared)", () => {
  it("accepts every report type and trims fields", () => {
    for (const type of PROBLEM_REPORT_TYPES) {
      const r = validateProblemReport({ ...valid, type, description: "  Algo falla aquí.  " });
      assert.equal(r.ok, true);
      if (r.ok) assert.equal(r.value.description, "Algo falla aquí.");
    }
  });

  it("rejects bad type, short/long description, and invalid email", () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ ...valid, type: "spam" }, "INVALID_REPORT_TYPE"],
      [{ ...valid, type: undefined }, "INVALID_REPORT_TYPE"],
      [{ ...valid, description: "corto" }, "DESCRIPTION_TOO_SHORT"],
      [{ ...valid, description: "          x" }, "DESCRIPTION_TOO_SHORT"],
      [{ ...valid, description: "x".repeat(REPORT_DESCRIPTION_MAX_LENGTH + 1) }, "DESCRIPTION_TOO_LONG"],
      [{ ...valid, contactEmail: "no-es-email" }, "INVALID_CONTACT_EMAIL"],
    ];
    for (const [body, code] of cases) {
      const r = validateProblemReport(body);
      assert.equal(r.ok, false, code);
      if (!r.ok) assert.equal(r.code, code);
    }
    const exactMax = validateProblemReport({ ...valid, description: "x".repeat(REPORT_DESCRIPTION_MAX_LENGTH) });
    assert.equal(exactMax.ok, true);
    const noEmail = validateProblemReport({ ...valid, contactEmail: "  " });
    assert.equal(noEmail.ok, true);
    if (noEmail.ok) assert.equal(noEmail.value.contactEmail, undefined);
  });
});

describe("POST /reports", () => {
  beforeEach(() => {
    for (const k of envKeys) delete process.env[k];
    resetMailHttpClient();
    resetProblemReportsForTests();
    reportRateLimiter.reset();
  });

  after(() => {
    for (const k of envKeys) {
      if (prevEnv[k] === undefined) delete process.env[k];
      else process.env[k] = prevEnv[k];
    }
    resetMailHttpClient();
  });

  it("stores a valid report and returns the Spanish success message", async () => {
    await withApp(async (base) => {
      const res = await post(base, valid);
      assert.equal(res.status, 201);
      assert.equal(res.json.message, REPORT_SUCCESS_MESSAGE);
      assert.equal(res.json.message, "Gracias, recibimos tu reporte.");
      assert.equal(problemReports.length, 1);
      const stored = problemReports[0];
      assert.equal(stored.id, res.json.id);
      assert.equal(stored.type, "appointment");
      assert.equal(stored.contactEmail, "paciente@example.com");
      assert.equal(stored.pageUrl, valid.pageUrl);
      assert.equal(stored.userAgent, valid.userAgent);
      assert.equal(stored.resolved, false);
      assert.equal(stored.userId, undefined);
      assert.ok(stored.submitterIpHash && !stored.submitterIpHash.includes("203.0.113"));
    });
  });

  it("returns 400 with a clear error for invalid input and stores nothing", async () => {
    await withApp(async (base) => {
      const short = await post(base, { ...valid, description: "mal" });
      assert.equal(short.status, 400);
      assert.equal(short.json.code, "DESCRIPTION_TOO_SHORT");
      assert.equal(short.json.field, "description");
      assert.match(short.json.error, /mínimo 10/);
      const badType = await post(base, { ...valid, type: "hack" });
      assert.equal(badType.status, 400);
      assert.equal(badType.json.code, "INVALID_REPORT_TYPE");
      const badEmail = await post(base, { ...valid, contactEmail: "x@" });
      assert.equal(badEmail.status, 400);
      assert.equal(badEmail.json.code, "INVALID_CONTACT_EMAIL");
      assert.equal(problemReports.length, 0);
    });
  });

  it("records the logged-in user from the token (never from the body)", async () => {
    await withApp(async (base) => {
      const res = await post(base, { ...valid, userId: "spoofed", userRole: "admin" }, { token: doctorToken() });
      assert.equal(res.status, 201);
      assert.equal(problemReports[0].userId, "doc-1");
      assert.equal(problemReports[0].userRole, "doctor");
      const anon = await post(base, { ...valid, userId: "spoofed" }, { token: "garbage" });
      assert.equal(anon.status, 201);
      assert.equal(problemReports[1].userId, undefined);
    });
  });

  it("rate-limits to 5 reports per IP per hour", async () => {
    await withApp(async (base) => {
      const ip = "198.51.100.7";
      for (let i = 0; i < REPORTS_PER_IP_PER_HOUR; i += 1) {
        const ok = await post(base, valid, { ip });
        assert.equal(ok.status, 201, `report ${i + 1}`);
      }
      const limited = await post(base, valid, { ip });
      assert.equal(limited.status, 429);
      assert.equal(limited.json.code, "RATE_LIMITED");
      assert.ok(Number(limited.headers.get("retry-after")) > 0);
      assert.equal(problemReports.length, REPORTS_PER_IP_PER_HOUR);
      // A different IP is unaffected.
      const other = await post(base, valid, { ip: "198.51.100.8" });
      assert.equal(other.status, 201);
    });
  });

  it("sliding window frees the quota after an hour", () => {
    let now = 1_000_000;
    const limiter = new SlidingWindowRateLimiter(2, 60 * 60 * 1000, () => now);
    limiter.record("k");
    limiter.record("k");
    assert.equal(limiter.isLimited("k"), true);
    now += 60 * 60 * 1000 + 1;
    assert.equal(limiter.isLimited("k"), false);
  });

  it("honeypot: pretends success but stores and emails nothing", async () => {
    configureMail();
    const calls = mockResend("ok");
    await withApp(async (base) => {
      const res = await post(base, { ...valid, website: "http://spam.example" });
      assert.equal(res.status, 201);
      assert.equal(res.json.message, REPORT_SUCCESS_MESSAGE);
      assert.equal(res.json.id, undefined);
      assert.equal(problemReports.length, 0);
      assert.equal(calls.length, 0);
    });
  });

  it("emails rafaelarturomateo@gmail.com by default with reply-to the reporter", async () => {
    configureMail();
    const calls = mockResend("ok");
    await withApp(async (base) => {
      const res = await post(base, valid);
      assert.equal(res.status, 201);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, RESEND_API_URL);
      assert.deepEqual(calls[0].body.to, ["rafaelarturomateo@gmail.com"]);
      assert.equal(DEFAULT_REPORTS_TO, "rafaelarturomateo@gmail.com");
      assert.equal(calls[0].body.reply_to, "paciente@example.com");
      assert.equal(calls[0].body.subject, "[DoctoresRD] Reporte: Problema con una cita");
      assert.match(calls[0].body.text, /No puedo reservar la cita del martes/);
      assert.match(calls[0].body.text, /doctors\/doc-1\/book/);
      assert.equal(problemReports[0].emailSent, true);
    });
  });

  it("uses REPORTS_TO when set, and no reporter reply-to without an email", async () => {
    configureMail();
    process.env.REPORTS_TO = "soporte@doctoresrd.com";
    const calls = mockResend("ok");
    await withApp(async (base) => {
      const res = await post(base, { ...valid, type: "payment", contactEmail: "" });
      assert.equal(res.status, 201);
      assert.deepEqual(calls[0].body.to, ["soporte@doctoresrd.com"]);
      assert.equal(calls[0].body.reply_to, undefined);
      assert.equal(calls[0].body.subject, "[DoctoresRD] Reporte: Pago");
    });
    process.env.REPORTS_TO = "not-an-email";
    assert.equal(getReportsRecipient(), DEFAULT_REPORTS_TO);
  });

  it("email failure (HTTP error, network error, or not configured) still returns 201", async () => {
    await withApp(async (base) => {
      // Not configured: no fetch at all.
      const notConfigured = mockResend("ok");
      const r0 = await post(base, valid);
      assert.equal(r0.status, 201);
      assert.equal(notConfigured.length, 0);

      configureMail();
      mockResend("http_error");
      const r1 = await post(base, valid);
      assert.equal(r1.status, 201);

      const thrown = mockResend("throw");
      const r2 = await post(base, valid);
      assert.equal(r2.status, 201);
      assert.equal(thrown.length, 1);

      assert.equal(problemReports.length, 3);
      assert.ok(problemReports.every((r) => r.emailSent === false));
    });
  });

  it("escapes HTML in the email body", () => {
    const msg = buildProblemReportEmail({
      id: "rep-x",
      type: "other",
      description: "<script>alert(1)</script> no funciona",
      resolved: false,
      emailSent: false,
      createdAt: new Date().toISOString(),
    });
    assert.ok(msg.html && !msg.html.includes("<script>"));
    assert.ok(msg.html!.includes("&lt;script&gt;"));
    assert.equal(msg.subject, "[DoctoresRD] Reporte: Otro");
  });
});

describe("admin reports", () => {
  beforeEach(() => {
    for (const k of envKeys) delete process.env[k];
    resetProblemReportsForTests();
    reportRateLimiter.reset();
  });

  it("GET/PATCH /admin/reports require an admin token", async () => {
    await withApp(async (base) => {
      await post(base, valid);
      const id = problemReports[0].id;
      const none = await fetch(`${base}/admin/reports`);
      assert.equal(none.status, 401);
      const asDoctor = await fetch(`${base}/admin/reports`, {
        headers: { Authorization: `Bearer ${doctorToken()}` },
      });
      assert.equal(asDoctor.status, 403);
      const patchNoAuth = await fetch(`${base}/admin/reports/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resolved: true }),
      });
      assert.equal(patchNoAuth.status, 401);
      const patchDoctor = await fetch(`${base}/admin/reports/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${doctorToken()}` },
        body: JSON.stringify({ resolved: true }),
      });
      assert.equal(patchDoctor.status, 403);
      assert.equal(problemReports[0].resolved, false);
    });
  });

  it("lists newest first without server-only fields, and toggles resolved", async () => {
    await withApp(async (base) => {
      await post(base, { ...valid, description: "Primer reporte de prueba" });
      await new Promise((r) => setTimeout(r, 5));
      await post(base, { ...valid, type: "other", description: "Segundo reporte de prueba" });
      const auth = { Authorization: `Bearer ${adminToken()}` };
      const list = await fetch(`${base}/admin/reports`, { headers: auth });
      assert.equal(list.status, 200);
      const rows = (await list.json()) as any[];
      assert.equal(rows.length, 2);
      assert.equal(rows[0].description, "Segundo reporte de prueba");
      assert.equal(rows[1].description, "Primer reporte de prueba");
      assert.ok(rows.every((r) => !("submitterIpHash" in r)));

      const patch = (body: unknown, id = rows[1].id) =>
        fetch(`${base}/admin/reports/${id}`, {
          method: "PATCH",
          headers: { ...auth, "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      const resolved = await patch({ resolved: true });
      assert.equal(resolved.status, 200);
      const rj = (await resolved.json()) as any;
      assert.equal(rj.resolved, true);
      assert.ok(rj.resolvedAt);
      const reopened = (await (await patch({ resolved: false })).json()) as any;
      assert.equal(reopened.resolved, false);
      assert.equal(reopened.resolvedAt, null);
      assert.equal((await patch({ resolved: "yes" })).status, 400);
      assert.equal((await patch({ resolved: true }, "rep-missing")).status, 404);
    });
  });
});
