/** QA BUG-002: orange text must meet WCAG AA (4.5:1) on white and on --primary-soft. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const css = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const lum = (hex: string) => {
  const c = hex.replace("#", "").match(/../g)!.map((x) => parseInt(x, 16) / 255);
  const l = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
};
const ratio = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};
const varOf = (s: string, name: string) => s.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`))![1];

describe("orange text contrast", () => {
  const index = css("../index.css");
  it("--primary-text is ≥ 4.5:1 on white and on --primary-soft", () => {
    const text = varOf(index, "primary-text");
    assert.ok(ratio(text, "#ffffff") >= 4.5, `white ${ratio(text, "#ffffff")}`);
    assert.ok(ratio(text, varOf(index, "primary-soft")) >= 4.5);
  });
  it("no stylesheet uses --primary (3.5:1) as a text colour", () => {
    for (const f of ["../index.css", "../emr.css", "../seo/seo.css"]) {
      assert.doesNotMatch(css(f), /^\s*color:\s*var\(--primary\)\s*;/m, f);
    }
  });
});
