import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Server } from "node:http";
import express from "express";
import {
  coerceEducation,
  parseEducationInput,
  EDUCATION_MAX_ENTRIES,
  type EducationEntry,
} from "@doctoresrd/shared";
import { doctors, getDoctor } from "../data/fake";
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

const NOW = new Date("2026-09-25T12:00:00Z");

describe("education (shared rules)", () => {
  it("keeps structured entries in order, trims text and drops empty rows", () => {
    const r = parseEducationInput(
      [
        { institution: "  Universidad   Autónoma de Santo Domingo ", title: " Doctor en Medicina ", startYear: "2000", endYear: 2006 },
        { institution: "", title: "", startYear: "", endYear: "" },
        { institution: "Hospital Infantil Robert Reid Cabral", title: "Residencia en Pediatría" },
        null,
      ],
      NOW
    );
    assert.deepEqual(r, {
      ok: true,
      value: [
        { institution: "Universidad Autónoma de Santo Domingo", title: "Doctor en Medicina", startYear: 2000, endYear: 2006 },
        { institution: "Hospital Infantil Robert Reid Cabral", title: "Residencia en Pediatría" },
      ],
    });
  });

  it("migrates legacy text (one school per line / string list) into entries without losing text", () => {
    assert.deepEqual(parseEducationInput("MD UASD\n\n  Fellowship Mount Sinai  ", NOW), {
      ok: true,
      value: [{ institution: "MD UASD" }, { institution: "Fellowship Mount Sinai" }],
    });
    assert.deepEqual(coerceEducation(["MD UASD", " ", "Residency Hospital Regional"]), [
      { institution: "MD UASD" },
      { institution: "Residency Hospital Regional" },
    ]);
    // A lone legacy "university" field becomes the first entry's institution.
    assert.deepEqual(coerceEducation([{ university: "PUCMM", degree: "MD" }]), [
      { institution: "PUCMM", title: "MD" },
    ]);
    // Title-only legacy rows are promoted so the text still shows.
    assert.deepEqual(coerceEducation([{ title: "Ortodoncia" }]), [{ institution: "Ortodoncia" }]);
    assert.deepEqual(coerceEducation(null), []);
    assert.deepEqual(coerceEducation("MD INTEC"), [{ institution: "MD INTEC" }]);
  });

  it("requires an institution when a row has any content", () => {
    for (const row of [{ title: "Doctor en Medicina" }, { startYear: 2001 }, { institution: "   ", endYear: "2010" }]) {
      const r = parseEducationInput([{ institution: "UASD" }, row], NOW);
      assert.deepEqual(r, { ok: false, code: "EDUCATION_INSTITUTION_REQUIRED", index: 1 });
    }
  });

  it("enforces max entries, length limits and valid years", () => {
    const many = Array.from({ length: EDUCATION_MAX_ENTRIES + 1 }, (_, i) => ({ institution: `Hospital ${i + 1}` }));
    assert.equal(parseEducationInput(many.slice(0, EDUCATION_MAX_ENTRIES), NOW).ok, true);
    assert.equal((parseEducationInput(many, NOW) as { code: string }).code, "EDUCATION_TOO_MANY");
    assert.deepEqual(parseEducationInput([{ institution: "x".repeat(121) }], NOW), {
      ok: false,
      code: "EDUCATION_TOO_LONG",
      index: 0,
    });
    assert.equal((parseEducationInput([{ institution: "UASD", title: "y".repeat(121) }], NOW) as { code: string }).code, "EDUCATION_TOO_LONG");
    for (const y of ["20a0", "1850", 2040, 2000.5, "99"]) {
      assert.equal(
        (parseEducationInput([{ institution: "UASD", startYear: y }], NOW) as { code: string }).code,
        "EDUCATION_INVALID_YEAR",
        String(y)
      );
    }
    assert.deepEqual(parseEducationInput([{ institution: "UASD", startYear: 2010, endYear: 2004 }], NOW), {
      ok: false,
      code: "EDUCATION_YEAR_ORDER",
      index: 0,
    });
    assert.equal((parseEducationInput(42, NOW) as { code: string }).code, "EDUCATION_INVALID");
    assert.equal((parseEducationInput([42], NOW) as { code: string }).code, "EDUCATION_INVALID");
  });
});

describe("education data", () => {
  it("fake doctors carry structured entries with an institution", () => {
    for (const d of doctors) {
      assert.ok(Array.isArray(d.education), d.id);
      for (const e of d.education) {
        assert.equal(typeof e, "object", `${d.id} has legacy string education`);
        assert.ok(e.institution.trim(), `${d.id} entry without institution`);
      }
    }
  });

  it("Prisma stores education as JSON and the migration keeps legacy text in order", () => {
    const prismaDir = join(__dirname, "..", "..", "prisma");
    const schema = readFileSync(join(prismaDir, "schema.prisma"), "utf8");
    assert.match(schema, /education\s+Json\s+@default\("\[\]"\)/);
    const sql = readFileSync(
      join(prismaDir, "migrations", "20260925120000_education_entries", "migration.sql"),
      "utf8"
    );
    assert.match(sql, /jsonb_build_object\('institution', btrim\(t\.entry\)\) ORDER BY t\.ord/);
    assert.match(sql, /WITH ORDINALITY/);
    // Data is copied before the legacy column is dropped.
    assert.ok(sql.indexOf("UPDATE") < sql.indexOf("DROP COLUMN"));
    assert.match(sql, /RENAME COLUMN "education_entries" TO "education"/);
  });
});

describe("education API", () => {
  const entries: EducationEntry[] = [
    { institution: "Hospital Mount Sinai, Nueva York", title: "Fellowship en Cardiología", startYear: 2008, endYear: 2011 },
    { institution: "Universidad Autónoma de Santo Domingo (UASD)", title: "Doctora en Medicina" },
    { institution: "Hospital Salvador B. Gautier" },
  ];

  it("save → load roundtrip: the editor's entries come back in order on /me and the public profile", async () => {
    const doc = getDoctor("doc-1")!;
    const original = doc.education;
    try {
      await withApp(async (call) => {
        const saved = await call(
          "POST",
          "/me/profile",
          { education: [entries[0], { institution: "", title: "" }, entries[1], entries[2]] },
          "doc-1"
        );
        assert.equal(saved.status, 200);
        assert.deepEqual(saved.json.education, entries);

        const me = await call("GET", "/me", undefined, "doc-1");
        assert.equal(me.status, 200);
        assert.deepEqual(me.json.education, entries);

        const pub = await call("GET", "/doc-1");
        assert.equal(pub.status, 200);
        assert.deepEqual(pub.json.education, entries);

        // Reorder + remove, then clear.
        const reordered = await call("POST", "/me/profile", { education: [entries[2], entries[0]] }, "doc-1");
        assert.deepEqual(reordered.json.education, [entries[2], entries[0]]);
        const cleared = await call("POST", "/me/profile", { education: [] }, "doc-1");
        assert.deepEqual(cleared.json.education, []);
        assert.deepEqual((await call("GET", "/doc-1")).json.education, []);

        // Omitting education leaves it alone.
        await call("POST", "/me/profile", { education: entries }, "doc-1");
        const untouched = await call("POST", "/me/profile", { bio: doc.bio ?? "" }, "doc-1");
        assert.deepEqual(untouched.json.education, entries);
      });
    } finally {
      doc.education = original;
    }
  });

  it("accepts legacy newline text from old clients and stores structured entries", async () => {
    const doc = getDoctor("doc-1")!;
    const original = doc.education;
    try {
      await withApp(async (call) => {
        const r = await call("POST", "/me/profile", { education: "MD UASD\nFellowship Mount Sinai" }, "doc-1");
        assert.equal(r.status, 200);
        assert.deepEqual(r.json.education, [{ institution: "MD UASD" }, { institution: "Fellowship Mount Sinai" }]);
      });
    } finally {
      doc.education = original;
    }
  });

  it("rejects invalid education with 400 and the row index, without changing the profile", async () => {
    const doc = getDoctor("doc-1")!;
    const before = { education: JSON.stringify(doc.education), name: doc.name };
    await withApp(async (call) => {
      const cases: [unknown, string, number | undefined][] = [
        [[{ institution: "UASD" }, { title: "Residencia" }], "EDUCATION_INSTITUTION_REQUIRED", 1],
        [Array.from({ length: 16 }, (_, i) => ({ institution: `H${i}` })), "EDUCATION_TOO_MANY", 15],
        [[{ institution: "z".repeat(200) }], "EDUCATION_TOO_LONG", 0],
        [[{ institution: "UASD", startYear: "abcd" }], "EDUCATION_INVALID_YEAR", 0],
        [{ institution: "UASD" }, "EDUCATION_INVALID", undefined],
      ];
      for (const [education, code, index] of cases) {
        const r = await call("POST", "/me/profile", { education, name: "No debe guardarse" }, "doc-1");
        assert.equal(r.status, 400, code);
        assert.equal(r.json.code, code);
        assert.equal(r.json.index, index);
        assert.match(r.json.error, /Formación/);
      }
    });
    assert.equal(JSON.stringify(doc.education), before.education);
    assert.equal(doc.name, before.name);
  });
});
