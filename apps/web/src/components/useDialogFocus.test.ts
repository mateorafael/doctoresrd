import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { FOCUSABLE_SELECTOR, trapTarget } from "./useDialogFocus";

describe("trapTarget (dialog focus trap, QA P12-04)", () => {
  const list = ["select", "textarea", "cancel", "send"];
  it("Tab on the last element wraps to the first", () => {
    assert.equal(trapTarget(list, "send", false), "select");
  });
  it("Shift+Tab on the first element wraps to the last", () => {
    assert.equal(trapTarget(list, "select", true), "send");
  });
  it("focus outside the dialog is pulled back in", () => {
    assert.equal(trapTarget(list, "page-link", false), "select");
    assert.equal(trapTarget(list, "page-link", true), "send");
    assert.equal(trapTarget(list, null, false), "select");
  });
  it("lets the browser move focus normally in the middle", () => {
    assert.equal(trapTarget(list, "textarea", false), null);
    assert.equal(trapTarget(list, "cancel", true), null);
  });
  it("no focusable elements → no-op", () => {
    assert.equal(trapTarget([], "x", false), null);
  });
  it("selector skips disabled and hidden inputs", () => {
    assert.match(FOCUSABLE_SELECTOR, /button:not\(\[disabled\]\)/);
    assert.match(FOCUSABLE_SELECTOR, /:not\(\[type="hidden"\]\)/);
  });
});
