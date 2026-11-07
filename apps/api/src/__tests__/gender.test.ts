import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Server } from "node:http";
import express from "express";
import { GENDERS, isGender, parseGenderInput } from "@doctoresrd/shared";
import { doctors, getDoctor } from "../data/fake";
import { registerDoctorUser } from "../data/authStore";
import { signToken } from "../middleware/auth";
import { doctorsRouter } from "../routes/doctors";

type Call = (
  method: string,
  path: string,
  body?: unknown,
  doctorId?: string | null
) => Promise<{ status: number; json: any }>;

async function withApp(run: (call: Call) => Promise<void>): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use("/doctors", doctorsRouter);
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  const base = `http://127.0.0.1:${addr.port}`;
  const call: Call = async (method, path, body, doctorId = null) => {
    const res = await fetch(`${base}/doctors${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(doctorId
          ? {
              Authorization: `Bearer ${signToken({
                sub: doctorId,
                role: "doctor",
                email: `${doctorId}@example.com`,
              })}`,
            }
          : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() };
  };
  try {
    await run(call);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("gender (shared rules)", () => {
  it("only knows female and male", () => {
    assert.deepEqual([...GENDERS], ["female", "male"]);
    assert.equal(isGender("female"), true);
    assert.equal(isGender("male"), true);
    for (const v of ["other", "Other", "non-binary", "prefer_not_to_say", "", null, undefined, 1]) {
      assert.equal(isGender(v), false, `isGender(${String(v)})`);
    }
  });

  it("parseGenderInput accepts female, male or null and rejects the rest", () => {
    assert.deepEqual(parseGenderInput("female"), { ok: true, value: "female" });
    assert.deepEqual(parseGenderInput("male"), { ok: true, value: "male" });
    assert.deepEqual(parseGenderInput(null), { ok: true, value: null });
    for (const v of ["other", "", "FEMALE", "x", 0, true, {}]) {
      assert.deepEqual(parseGenderInput(v), { ok: false, code: "INVALID_GENDER" });
    }
  });
});

describe("gender data", () => {
  it("fake doctors are only female or male", () => {
    assert.ok(doctors.length > 0);
    for (const d of doctors) {
      assert.ok(d.gender === null || isGender(d.gender), `${d.id} has gender ${d.gender}`);
    }
  });

  it("new doctor registrations start with gender unset (null), not 'other'", async () => {
    const profile = await registerDoctorUser({
      email: `gender-test-${Date.now()}@example.com`,
      password: "password123",
      name: "Dra. Prueba Género",
    });
    assert.equal(profile.gender, null);
  });

  it("Prisma enum has no 'other' and the migration maps 'other' to NULL", () => {
    const prismaDir = join(__dirname, "..", "..", "prisma");
    const schema = readFileSync(join(prismaDir, "schema.prisma"), "utf8");
    const enumBody = schema.match(/enum Gender \{([^}]*)\}/)?.[1] ?? "";
    assert.deepEqual(enumBody.trim().split(/\s+/), ["female", "male"]);
    assert.match(schema, /gender\s+Gender\?/);

    const sql = readFileSync(
      join(prismaDir, "migrations", "20260925110000_gender_female_male_only", "migration.sql"),
      "utf8"
    );
    assert.match(sql, /ALTER COLUMN "gender" DROP NOT NULL/);
    assert.match(sql, /UPDATE "doctors" SET "gender" = NULL WHERE "gender" = 'other'/);
    assert.match(sql, /CREATE TYPE "Gender" AS ENUM \('female', 'male'\)/);
    // The NULL mapping must run before the column is cast to the new enum.
    assert.ok(sql.indexOf("UPDATE") < sql.indexOf("USING"));
  });
});

describe("gender API", () => {
  it("GET /doctors filters by female / male", async () => {
    // Filtering fixture: both genders must also pass directory verification.
    getDoctor("doc-2")!.verificationStatus = "verified";
    await withApp(async (call) => {
      for (const g of ["female", "male"] as const) {
        const r = await call("GET", `/?gender=${g}`);
        assert.equal(r.status, 200);
        assert.ok(r.json.length >= 1, `no ${g} doctors`);
        assert.ok(r.json.every((d: { gender: string }) => d.gender === g));
      }
      const any = await call("GET", "/");
      assert.equal(any.status, 200);
      assert.ok(any.json.length >= 2);
    });
  });

  it("GET /doctors rejects other gender values with 400", async () => {
    await withApp(async (call) => {
      for (const g of ["other", "nonbinary", "x"]) {
        const r = await call("GET", `/?gender=${g}`);
        assert.equal(r.status, 400, g);
        assert.equal(r.json.code, "INVALID_GENDER");
      }
    });
  });

  it("POST /doctors/me/profile accepts female, male and null", async () => {
    const doc = getDoctor("doc-1")!;
    const original = doc.gender;
    try {
      await withApp(async (call) => {
        let r = await call("POST", "/me/profile", { gender: "male" }, "doc-1");
        assert.equal(r.status, 200);
        assert.equal(r.json.gender, "male");
        r = await call("POST", "/me/profile", { gender: null }, "doc-1");
        assert.equal(r.status, 200);
        assert.equal(r.json.gender, null);
        r = await call("POST", "/me/profile", { gender: "female" }, "doc-1");
        assert.equal(r.status, 200);
        assert.equal(r.json.gender, "female");
        // Omitting gender leaves it alone.
        r = await call("POST", "/me/profile", { bio: doc.bio ?? "" }, "doc-1");
        assert.equal(r.status, 200);
        assert.equal(r.json.gender, "female");
      });
    } finally {
      doc.gender = original;
    }
  });

  it("POST /doctors/me/profile rejects 'other' (and anything else) with 400, without changing the profile", async () => {
    const doc = getDoctor("doc-1")!;
    const before = { gender: doc.gender, name: doc.name };
    await withApp(async (call) => {
      for (const g of ["other", "Other", "", "prefer_not_to_say", 3]) {
        const r = await call(
          "POST",
          "/me/profile",
          { gender: g, name: "Nombre que no debe guardarse" },
          "doc-1"
        );
        assert.equal(r.status, 400, String(g));
        assert.equal(r.json.code, "INVALID_GENDER");
      }
    });
    assert.equal(doc.gender, before.gender);
    assert.equal(doc.name, before.name);
  });
});
