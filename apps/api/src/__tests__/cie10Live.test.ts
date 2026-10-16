/**
 * OPT-IN live check against the OPS site (not part of `npm test`; CI/offline safe):
 *   CIE10_LIVE=1 npx tsx --test src/__tests__/cie10Live.test.ts
 * Verifies the parser still understands the OPS pages and that suggestions behave on the real list.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fetchOpsCie10 } from "../clinicalCodes/paho";
import { resolveCode, setCie10List, suggestCodes } from "../clinicalCodes/search";

const live = process.env.CIE10_LIVE === "1";

describe("OMS/OPS CIE-10 (live)", { skip: !live }, () => {
  it("loads thousands of 3/4-character codes and suggests well", async () => {
    const rows = await fetchOpsCie10();
    assert.ok(rows.length > 9000, String(rows.length));
    for (const [c] of rows) assert.match(c, /^[A-Z]\d\d\d?$/);
    assert.equal(new Set(rows.map((r) => r[0])).size, rows.length);
    setCie10List(rows);
    const top = (t: string) => suggestCodes(t).suggestions.filter((s) => s.system === "CIE-10").map((s) => s.code);
    assert.ok(top("absceso dental").includes("K04.7"), String(top("absceso dental")));
    assert.ok(top("gripe").includes("J11.1"));
    assert.ok(top("diabetes").some((c) => c.startsWith("E11") || c.startsWith("E10")), String(top("diabetes")));
    assert.ok(top("hipertensión").includes("I10"));
    assert.ok(top("dolor de cabeza").includes("R51"));
    assert.ok(top("resfriado").includes("J00"));
    assert.equal(resolveCode("CIE-10", "I10")!.display, "Hipertensión esencial (primaria)");
    assert.equal(resolveCode("CIE-10", "K02.52"), null);
  });
});
