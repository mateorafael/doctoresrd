import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

describe("Auxiliares B5 (web)", () => {
  it("no user-facing PENDIENTE placeholders in the auxiliares UI", () => {
    const dir = join(process.cwd(), "src/auxiliares");
    for (const f of readdirSync(dir).filter((x) => /\.tsx?$/.test(x) && !x.includes(".test."))) {
      assert.ok(!readFileSync(join(dir, f), "utf8").includes("PENDIENTE"), f);
    }
  });
  it("revocation asks for the password and sends confirm + reauth header", () => {
    const src = readFileSync(join(process.cwd(), "src/auxiliares/staffApi.ts"), "utf8");
    assert.match(src, /x-drd-reauth/);
    assert.match(src, /confirm: true, reassignTo/);
    assert.match(readFileSync(join(process.cwd(), "src/auxiliares/EquipoPage.tsx"), "utf8"), /type="password"/);
  });
});
