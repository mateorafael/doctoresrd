import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

/** /login cards: the Doctor card is a link; it must not get the global a:hover underline. */
describe("login role cards CSS", () => {
  const css = readFileSync(new URL("./emr.css", import.meta.url), "utf8");
  it("removes the underline on hover/focus for link cards (beats a:hover specificity)", () => {
    const rule = /a\.role-card:hover,[^{]*a\.role-card:focus-visible[^{]*\{[^}]*text-decoration:\s*none/s;
    assert.match(css, rule);
  });
  it("keeps a visible keyboard focus ring", () => {
    assert.match(css, /\.role-card:focus-visible\s*\{[^}]*outline:\s*3px solid/s);
  });
  it("centers the picker: container auto margins, centered text and cards", () => {
    assert.match(css, /\.role-cards\s*\{[^}]*margin:\s*1rem auto 0[^}]*justify-content:\s*center/s);
    assert.match(css, /\.role-picker\s*\{[^}]*text-align:\s*center/s);
    assert.match(css, /\.role-card\s*\{[^}]*align-items:\s*center[^}]*text-align:\s*center/s);
  });
});
