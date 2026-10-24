import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { formatCedula, maskCedula, normalizeCedula } from "./emr";

describe("utils/emr (re-export of @doctoresrd/shared/emr)", () => {
  it("has no local copy: re-exports packages/shared/src/emr.ts", () => {
    const web = readFileSync(new URL("./emr.ts", import.meta.url), "utf8");
    assert.match(web, /export \* from "@doctoresrd\/shared\/emr";/);
    assert.ok(!/export (function|const|type|interface) /.test(web), "no duplicated definitions in the web copy");
  });

  it("cédula helpers", () => {
    assert.equal(normalizeCedula("001-1234567-8"), "00112345678");
    assert.equal(normalizeCedula("0011234567"), null);
    assert.equal(formatCedula("00112345678"), "001-1234567-8");
    assert.equal(maskCedula("00112345678"), "***-****567-8");
  });
});
