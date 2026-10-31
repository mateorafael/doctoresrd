import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { passwordHint, tokenFromHash, LEGAL_ORDER } from "./staffApi";

describe("Auxiliares B2 (web)", () => {
  it("link tokens are read only from the URL fragment", () => {
    const t = "A".repeat(43);
    assert.equal(tokenFromHash(`#t=${t}`), t);
    assert.equal(tokenFromHash("#t=short"), null);
    assert.equal(tokenFromHash(""), null);
    assert.equal(tokenFromHash(`#x=1&t=${t}`), t);
  });
  it("password hint mirrors the 12-character minimum", () => {
    assert.ok(passwordHint("corta"));
    assert.equal(passwordHint("Caballo-Verde-42"), null);
  });
  it("three separate legal documents in fixed order", () => {
    assert.deepEqual([...LEGAL_ORDER], ["privacidad", "terminos", "confidencialidad"]);
  });
});
