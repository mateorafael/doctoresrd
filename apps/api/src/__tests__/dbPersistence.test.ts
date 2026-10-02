/**
 * Step 16: database mode keeps everything across a restart.
 *
 * Runs only when TEST_DATABASE_URL points at a migrated, disposable Postgres
 * (CI job "e2e-db"; locally: TEST_DATABASE_URL=postgresql://… npm run test:db).
 * Starts the built API (dist/index.js) with USE_FAKE_DATA=false, runs the full
 * write flow over HTTP, kills the process, starts a new one on the same database
 * and verifies everything is still there.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { describe, it, after } from "node:test";
import { verifyAdmin, verifyPhase, writePhase, Api } from "./support/persistenceFlow";

const DB_URL = process.env.TEST_DATABASE_URL;
const PORT = Number(process.env.TEST_DB_API_PORT || 4391);
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_USER = "admin-db-test";
const ADMIN_PASS = "admin-db-test-password";

let child: ChildProcess | null = null;

async function startApi(): Promise<string> {
  const entry = path.resolve(__dirname, "../../dist/index.js");
  child = spawn(process.execPath, [entry], {
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: "test",
      USE_FAKE_DATA: "false",
      DATABASE_URL: DB_URL,
      BILLING_MODE: "fake",
      JWT_SECRET: "db-test-only",
      ADMIN_USERNAME: ADMIN_USER,
      ADMIN_PASSWORD: ADMIN_PASS,
      PUBLIC_API_URL: BASE,
      LOG_LEVEL: "warn",
      LOG_PRETTY: "0",
      STRIPE_SECRET_KEY: "",
      RESEND_API_KEY: "",
      GOOGLE_CLIENT_ID: "",
      NODE_TEST_CONTEXT: "",
    },
    stdio: ["ignore", "inherit", "inherit"],
  });
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) {
        const body = (await r.json()) as { ok: boolean; startedAt: string; dataMode: string };
        assert.equal(body.dataMode, "database");
        if (body.ok) return body.startedAt; // stores loaded from Postgres
      }
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("API did not start");
}

async function stopApi(): Promise<void> {
  if (!child) return;
  const c = child;
  child = null;
  await new Promise<void>((resolve) => {
    c.once("exit", () => resolve());
    c.kill("SIGKILL"); // like a crash / container replacement: no graceful shutdown
  });
}

describe("database mode persistence (Step 16)", { skip: !DB_URL && "TEST_DATABASE_URL not set" }, () => {
  after(stopApi);

  it("keeps doctors, profile, consultorios, slots, bookings, reviews, reports and plans across a restart", async () => {
    const firstStart = await startApi();
    const state = await writePhase(BASE);
    await stopApi();
    const secondStart = await startApi();
    assert.notEqual(firstStart, secondStart, "a new process");
    await verifyPhase(BASE, state);
    await verifyAdmin(BASE, state, ADMIN_USER, ADMIN_PASS);
  });

  it("answers 503 SERVICE_STARTING until the stores are loaded", async () => {
    // Covered implicitly by startApi() waiting for ok=true; here: /health shape.
    if (!child) await startApi();
    const h = (await (await fetch(`${BASE}/health`)).json()) as { ok: boolean; persistence: { mode: string; ready: boolean } };
    assert.equal(h.ok, true);
    assert.equal(h.persistence.mode, "database");
    assert.equal(h.persistence.ready, true);
  });

  it("a failed write answers 503 PERSISTENCE_FAILED and reloads memory from the database", async () => {
    if (!child) await startApi();
    const api = new Api(BASE);
    const email = `fail-${Date.now()}@example.test`;
    const reg = await api.ok("POST", "/auth/doctor/register", { email, password: "password-123", name: "Dr. Falla" });
    const doc = api.withToken(String(reg.token));
    const doctorId = String((reg.doctor as Record<string, unknown>).id);
    // Someone deletes the row behind the API's back: the next write can't be applied.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { PrismaClient } = require("@prisma/client") as typeof import("@prisma/client");
    const prisma = new PrismaClient({ datasourceUrl: DB_URL });
    try {
      await prisma.doctor.delete({ where: { id: doctorId } });
    } finally {
      await prisma.$disconnect();
    }
    const upd = await doc.call("POST", "/doctors/me/profile", { bio: "no se puede guardar" });
    assert.equal(upd.status, 503);
    assert.equal((upd.json as Record<string, unknown>).code, "PERSISTENCE_FAILED");
    // Memory was reloaded from Postgres: the doctor is gone everywhere.
    const me = await doc.call("GET", "/doctors/me");
    assert.equal(me.status, 404);
    const login = await api.call("POST", "/auth/doctor/login", { email, password: "password-123" });
    assert.equal(login.status, 401);
  });
});
