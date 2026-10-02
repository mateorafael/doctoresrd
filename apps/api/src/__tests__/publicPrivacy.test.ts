import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Server } from "node:http";
import express from "express";
import { PRIVATE_DOCTOR_FIELDS, toPublicDoctor } from "@doctoresrd/shared";
import { doctors, getDoctor, isPubliclyListed } from "../data/fake";
import { signToken } from "../middleware/auth";
import { doctorsRouter } from "../routes/doctors";

/**
 * Public doctor responses (search list and public profile) must not leak the
 * doctor's email, exequátur request data, credentials or other server-only state.
 * The owner (/doctors/me, or their own /doctors/:id) and admins still see them.
 */

const FORBIDDEN_ANYWHERE = [
  "email",
  "exequaturNumber",
  "exequaturSpecialtyId",
  "password",
  "passwordHash",
  "loginIpHashes",
  "googleRefreshToken",
  "refreshToken",
  "accessToken",
  "stripeCustomerId",
  "stripeSubscriptionId",
  "submitterIpHash",
  "submitterFingerprint",
];

function collectKeys(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => collectKeys(x, out));
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      out.add(k);
      collectKeys(x, out);
    }
  }
  return out;
}

function assertNoPrivate(json: unknown, where: string) {
  const keys = collectKeys(json);
  for (const k of FORBIDDEN_ANYWHERE) {
    assert.ok(!keys.has(k), `${where} must not include "${k}"`);
  }
  assert.ok(!JSON.stringify(json).includes("@"), `${where} must not include an email address`);
}

async function withApp(
  run: (get: (path: string, auth?: { sub: string; role: "doctor" | "admin" }) => Promise<{ status: number; json: any }>) => Promise<void>
) {
  const app = express();
  app.use(express.json());
  app.use("/doctors", doctorsRouter);
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  const base = `http://127.0.0.1:${addr.port}`;
  try {
    await run(async (path, auth) => {
      const res = await fetch(`${base}/doctors${path}`, {
        headers: auth
          ? {
              Authorization: `Bearer ${signToken({
                sub: auth.sub,
                role: auth.role,
                email: `${auth.sub}@example.com`,
              })}`,
            }
          : {},
      });
      return { status: res.status, json: await res.json() };
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("public doctor responses hide private fields", () => {
  it("toPublicDoctor strips private fields and internal verification/plan state", () => {
    const out = toPublicDoctor({
      id: "x",
      name: "Dra. X",
      email: "x@example.com",
      exequaturNumber: "123-45",
      exequaturSpecialtyId: "cardiology",
      verificationStatus: "rejected" as const,
      licenseVerifiedUntil: "2030-01-01",
      subscriptionStatus: "past_due" as const,
    });
    for (const k of PRIVATE_DOCTOR_FIELDS) assert.ok(!(k in out), `stripped ${k}`);
    assert.equal(out.verificationStatus, "none");
    assert.equal(out.licenseVerifiedUntil, null);
    assert.equal(out.subscriptionStatus, "active");
    const verified = toPublicDoctor({ verificationStatus: "verified" as const, licenseVerifiedUntil: "2030-01-01" });
    assert.equal(verified.verificationStatus, "verified");
    assert.equal(verified.licenseVerifiedUntil, "2030-01-01");
  });

  it("GET /doctors (search) has no email or other private fields", async () => {
    await withApp(async (get) => {
      const res = await get("/");
      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.json) && res.json.length > 0);
      assertNoPrivate(res.json, "GET /doctors");
    });
  });

  it("GET /doctors/:id (anonymous) has no email or other private fields", async () => {
    const pub = doctors.find((d) => isPubliclyListed(d) && d.email)!;
    assert.ok(pub, "fixture: a public doctor with an email");
    await withApp(async (get) => {
      const res = await get(`/${pub.id}`);
      assert.equal(res.status, 200);
      assert.equal(res.json.id, pub.id);
      assertNoPrivate(res.json, "GET /doctors/:id");
      const other = doctors.find((d) => d.id !== pub.id)!;
      const asOther = await get(`/${pub.id}`, { sub: other.id, role: "doctor" });
      assert.equal(asOther.status, 200);
      assertNoPrivate(asOther.json, "GET /doctors/:id as another doctor");
    });
  });

  it("owner and admin still see their private fields", async () => {
    const pub = doctors.find((d) => isPubliclyListed(d) && d.email)!;
    await withApp(async (get) => {
      const own = await get(`/${pub.id}`, { sub: pub.id, role: "doctor" });
      assert.equal(own.json.email, getDoctor(pub.id)!.email);
      const admin = await get(`/${pub.id}`, { sub: "admin", role: "admin" });
      assert.equal(admin.json.email, pub.email);
      const me = await get(`/me`, { sub: pub.id, role: "doctor" });
      assert.equal(me.status, 200);
      assert.equal(me.json.email, pub.email);
    });
  });
});
