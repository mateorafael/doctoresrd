import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { dict, type DictKey } from "../i18n/dict";
import { EDUCATION_MAX_ENTRIES } from "./education";
import {
  canAddEducationRow,
  draftRowsToEducation,
  educationErrorMessage,
  educationToDraftRows,
  formatEducationYears,
  isEducationErrorCode,
  isEducationRowEmpty,
  moveEducationRow,
  newEducationRow,
} from "./educationDraft";

const NOW = new Date("2026-09-25T12:00:00Z");
const tEs = (key: DictKey) => dict.es[key];

describe("web education mirror", () => {
  it("has no local copy: re-exports packages/shared/src/education.ts", () => {
    const web = readFileSync(new URL("./education.ts", import.meta.url), "utf8");
    assert.match(web, /export \* from "\.\.\/\.\.\/\.\.\/\.\.\/packages\/shared\/src\/education";/);
    assert.ok(!/export (function|const|type|interface) /.test(web), "no duplicated definitions in the web copy");
  });
});

describe("Formación editor rows", () => {
  it("loads saved entries as rows (years as text) and always shows at least one row", () => {
    const rows = educationToDraftRows([
      { institution: "UASD", title: "Doctor en Medicina", startYear: 2000, endYear: 2006 },
      { institution: "Hospital Robert Reid Cabral" },
    ]);
    assert.deepEqual(
      rows.map(({ key: _k, ...r }) => r),
      [
        { institution: "UASD", title: "Doctor en Medicina", startYear: "2000", endYear: "2006" },
        { institution: "Hospital Robert Reid Cabral", title: "", startYear: "", endYear: "" },
      ]
    );
    assert.notEqual(rows[0].key, rows[1].key);
    const empty = educationToDraftRows([]);
    assert.equal(empty.length, 1);
    assert.equal(isEducationRowEmpty(empty[0]), true);
  });

  it("loads legacy one-line-per-school data into rows so nothing is lost", () => {
    const rows = educationToDraftRows(["MD UASD", "Fellowship Mount Sinai"]);
    assert.deepEqual(
      rows.map((r) => [r.institution, r.title]),
      [
        ["MD UASD", ""],
        ["Fellowship Mount Sinai", ""],
      ]
    );
  });

  it("save ignores empty rows and keeps order", () => {
    const rows = [
      newEducationRow({ institution: "Hospital Mount Sinai", title: "Fellowship", startYear: "2008", endYear: "2011" }),
      newEducationRow(),
      newEducationRow({ institution: " UASD ", title: " MD " }),
    ];
    assert.deepEqual(draftRowsToEducation(rows, NOW), {
      ok: true,
      entries: [
        { institution: "Hospital Mount Sinai", title: "Fellowship", startYear: 2008, endYear: 2011 },
        { institution: "UASD", title: "MD" },
      ],
    });
    assert.deepEqual(draftRowsToEducation([newEducationRow()], NOW), { ok: true, entries: [] });
  });

  it("flags the row that has content but no institution, with a Spanish message", () => {
    const rows = [newEducationRow({ institution: "UASD" }), newEducationRow({ title: "Residencia en Pediatría" })];
    const r = draftRowsToEducation(rows, NOW);
    assert.deepEqual(r, { ok: false, code: "EDUCATION_INSTITUTION_REQUIRED", rowIndex: 1 });
    if (!r.ok) {
      assert.equal(
        educationErrorMessage(r.code, r.rowIndex, tEs),
        "Formación: escribe el nombre de la universidad u hospital (institución 2)."
      );
    }
    assert.equal(isEducationErrorCode("EDUCATION_TOO_MANY"), true);
    assert.equal(isEducationErrorCode("INVALID_URL"), false);
  });

  it("caps the + button at the max and reorders rows", () => {
    const full = Array.from({ length: EDUCATION_MAX_ENTRIES }, () => newEducationRow());
    assert.equal(canAddEducationRow(full), false);
    assert.equal(canAddEducationRow(full.slice(1)), true);
    assert.deepEqual(moveEducationRow(["a", "b", "c"], 2, -1), ["a", "c", "b"]);
    assert.deepEqual(moveEducationRow(["a", "b", "c"], 0, 1), ["b", "a", "c"]);
    const same = ["a", "b"];
    assert.equal(moveEducationRow(same, 0, -1), same);
    assert.equal(moveEducationRow(same, 1, 1), same);
  });

  it("formats years for the public card", () => {
    assert.equal(formatEducationYears({ institution: "x", startYear: 2000, endYear: 2006 }, "es"), "2000 – 2006");
    assert.equal(formatEducationYears({ institution: "x", startYear: 2008 }, "es"), "Desde 2008");
    assert.equal(formatEducationYears({ institution: "x", startYear: 2008 }, "en"), "Since 2008");
    assert.equal(formatEducationYears({ institution: "x", endYear: 2011 }, "en"), "2011");
    assert.equal(formatEducationYears({ institution: "x" }, "es"), "");
  });
});
