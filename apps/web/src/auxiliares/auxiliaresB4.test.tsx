import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { STATUS_LABEL, summary } from "./signApi";

describe("Auxiliares B4 (web)", () => {
  it("summarizes documents without free text", () => {
    assert.equal(summary({ docType: "receta", content: { medications: [{ name: "Amoxicilina" }, { name: "Ibuprofeno" }], body: "nota libre" } }), "Amoxicilina, Ibuprofeno");
    assert.equal(summary({ docType: "orden_laboratorio", content: { tests: [{ name: "HbA1c" }] } }), "HbA1c");
    assert.equal(summary({ docType: "dispensacion", content: { entryId: "e1" } }), "Despacho de receta");
  });
  it("status labels are human Spanish (no internal codes)", () => {
    for (const v of Object.values(STATUS_LABEL)) assert.ok(!/_|PENDIENTE/.test(v));
  });
});
