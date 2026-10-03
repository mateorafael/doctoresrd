import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { formatCedula, maskCedula, normalizeCedula } from "./emr";

describe("utils/emr (web mirror of packages/shared/src/emr.ts)", () => {
  it("is byte-identical to packages/shared/src/emr.ts", () => {
    const shared = readFileSync(new URL("../../../../packages/shared/src/emr.ts", import.meta.url), "utf8");
    const web = readFileSync(new URL("./emr.ts", import.meta.url), "utf8");
    assert.equal(web, shared, "copy packages/shared/src/emr.ts over the web mirror");
  });

  it("cédula helpers", () => {
    assert.equal(normalizeCedula("001-1234567-8"), "00112345678");
    assert.equal(normalizeCedula("0011234567"), null);
    assert.equal(formatCedula("00112345678"), "001-1234567-8");
    assert.equal(maskCedula("00112345678"), "***-****567-8");
  });
});
