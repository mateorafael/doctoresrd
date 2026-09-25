import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { dict, type Lang } from "../i18n/dict";
import { VerifiedSeal } from "./VerifiedSeal";

function decode(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&");
}

function render(lang: Lang): string {
  return decode(
    renderToStaticMarkup(
      createElement(VerifiedSeal, {
        label: dict[lang].exequaturSeal,
        tooltip: dict[lang].exequaturSealTooltip,
      })
    )
  );
}

const EXPECTED: Record<Lang, string> = {
  es: "Este usuario ha verificado su exequátur",
  en: "This user has verified their exequátur",
};

describe("VerifiedSeal tooltip (item 9)", () => {
  for (const lang of ["es", "en"] as const) {
    it(`renders the tooltip text in ${lang.toUpperCase()}`, () => {
      assert.equal(dict[lang].exequaturSealTooltip, EXPECTED[lang]);
      const html = render(lang);
      const tip = html.match(/<span role="tooltip" id="([^"]+)" class="verified-tooltip">([^<]*)<\/span>/);
      assert.ok(tip, `tooltip element missing: ${html}`);
      assert.equal(tip[2], EXPECTED[lang]);
      // The seal button is described by the tooltip, named by the short label, and keeps a native title fallback.
      assert.match(html, new RegExp(`aria-describedby="${tip[1]}"`));
      assert.match(html, new RegExp(`aria-label="${dict[lang].exequaturSeal}"`));
      assert.match(html, new RegExp(`title="${EXPECTED[lang]}"`));
      assert.match(html, /<button type="button" class="exequatur-seal"/);
      assert.match(html, /✓/);
    });
  }

  it("is closed by default (shown only on hover, focus or tap)", () => {
    const html = render("es");
    assert.match(html, /class="verified-seal"/);
    assert.doesNotMatch(html, /is-open/);
    assert.match(html, /aria-expanded="false"/);
  });
});
