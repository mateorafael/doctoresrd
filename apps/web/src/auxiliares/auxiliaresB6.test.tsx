import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { ACTION_STATUS } from "./permApi";

const src = (f: string) => readFileSync(join(process.cwd(), "src/auxiliares", f), "utf8");
describe("Auxiliares B6 (web)", () => {
  it("status labels are human-readable (no PENDIENTE)", () => {
    assert.equal(ACTION_STATUS.pendiente, "En espera de aprobación");
    for (const v of Object.values(ACTION_STATUS)) assert.ok(!v.includes("PENDIENTE"));
  });
  it("approve sends the exact payloadHash and asks for the password", () => {
    assert.match(src("permApi.ts"), /payloadHash: r\.payloadHash/);
    assert.match(src("ApprovalsPanel.tsx"), /type="password"/);
    assert.match(src("PermisosPage.tsx"), /con_aprobacion/);
  });
});
