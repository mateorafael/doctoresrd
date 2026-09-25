import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { dict } from "../i18n/dict";
import { REVIEW_TAG_OPTIONS, tagLabelKey } from "../utils/reviewTags";
import {
  TAG_COLOR_MAP,
  TAG_PALETTE,
  contrastRatio,
  reviewTagColor,
} from "../utils/reviewTagColors";
import { ReviewTag, ReviewTagList } from "./ReviewTag";

const css = readFileSync(new URL("../index.css", import.meta.url), "utf8");

/** Body of the first rule whose selector list is exactly `selector`. */
function rule(selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\>]/g, "\\$&");
  const m = css.match(new RegExp(`(?:^|\\n)${esc}\\s*\\{([^}]*)\\}`));
  assert.ok(m, `CSS rule ${selector} missing`);
  return m[1].replace(/\/\*[\s\S]*?\*\//g, "");
}

describe("review tag colors (item 23)", () => {
  it("maps every catalog tag explicitly, to a distinct palette color", () => {
    const names = REVIEW_TAG_OPTIONS.map((id) => {
      assert.ok(TAG_COLOR_MAP[id], `no explicit color for ${id}`);
      return reviewTagColor(id).name;
    });
    assert.equal(new Set(names).size, REVIEW_TAG_OPTIONS.length, `colors collide: ${names.join(", ")}`);
  });

  it("is deterministic (same tag = same color) and legacy aliases share their tag's color", () => {
    for (const id of REVIEW_TAG_OPTIONS) {
      assert.deepEqual(reviewTagColor(id), reviewTagColor(id));
      assert.deepEqual(reviewTagColor(` ${id.toUpperCase()} `), reviewTagColor(id));
    }
    assert.equal(reviewTagColor("amabilidad").name, reviewTagColor("amable").name);
    assert.equal(reviewTagColor("explicacion").name, reviewTagColor("explica_bien").name);
  });

  it("falls back to a stable hashed palette color for unknown tags", () => {
    const a = reviewTagColor("tag_nuevo_x");
    assert.ok(TAG_PALETTE.includes(a));
    assert.equal(reviewTagColor("tag_nuevo_x").name, a.name);
    const spread = new Set(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"].map((k) => reviewTagColor(`x_${k}`).name));
    assert.ok(spread.size >= 4, "hash fallback should spread across the palette");
  });

  it("keeps text readable: every swatch passes WCAG AA (4.5:1) and none is brand orange", () => {
    assert.ok(TAG_PALETTE.length >= 10);
    assert.equal(new Set(TAG_PALETTE.map((s) => s.name)).size, TAG_PALETTE.length);
    for (const s of TAG_PALETTE) {
      assert.ok(contrastRatio(s.fg, s.bg) >= 4.5, `${s.name} fg/bg ${contrastRatio(s.fg, s.bg).toFixed(2)}`);
      assert.ok(contrastRatio(s.fg, "#FFFFFF") >= 4.5, `${s.name} fg/white`);
      assert.notEqual(s.bg.toUpperCase(), "#FFF7ED");
      assert.notEqual(s.fg.toUpperCase(), "#9A3412");
    }
  });
});

describe("ReviewTag component (item 23)", () => {
  const label = dict.es[tagLabelKey("recomendado")];

  it("renders a colored display pill with the count glued to the label", () => {
    const html = renderToStaticMarkup(createElement(ReviewTag, { tagId: "recomendado", label, count: 6 }));
    const c = reviewTagColor("recomendado");
    assert.match(html, /^<span class="review-tag" data-tag="recomendado" data-color="rose"/);
    assert.ok(html.includes(`--tag-bg:${c.bg}`) && html.includes(`--tag-fg:${c.fg}`), html);
    assert.match(html, /<span class="review-tag__text">Recomendado<span class="review-tag__count">\u00a0·\u00a06<\/span><\/span>/);
  });

  it("renders a list of <li> pills, and nothing for no tags", () => {
    const html = renderToStaticMarkup(
      createElement(ReviewTagList, {
        tags: [{ id: "puntualidad" }, { id: "amabilidad" }],
        labelFor: (id: string) => dict.es[tagLabelKey(id)],
        ariaLabel: "Destacado",
      })
    );
    assert.match(html, /^<ul class="review-tag-list" aria-label="Destacado">/);
    assert.match(html, /<li class="review-tag" data-tag="puntualidad" data-color="blue"[^>]*><span class="review-tag__text">Buena puntualidad<\/span><\/li>/);
    assert.match(html, /<li class="review-tag" data-tag="amable" data-color="yellow"[^>]*><span class="review-tag__text">Amable<\/span><\/li>/);
    assert.equal(renderToStaticMarkup(createElement(ReviewTagList, { tags: [], labelFor: String })), "");
  });

  it("selectable: real checkbox, neutral with dot when unselected, check mark when selected", () => {
    const off = renderToStaticMarkup(createElement(ReviewTag, { tagId: "escucha", label: "Escucha", onToggle: () => {} }));
    assert.match(off, /^<label class="review-tag review-tag--selectable" data-tag="escucha" data-color="green"/);
    assert.match(off, /<input type="checkbox" class="review-tag__input"\/>/);
    assert.match(off, /<span class="review-tag__mark" aria-hidden="true"><\/span>/);
    const on = renderToStaticMarkup(createElement(ReviewTag, { tagId: "escucha", label: "Escucha", onToggle: () => {}, selected: true }));
    assert.match(on, /class="review-tag review-tag--selectable is-selected"/);
    assert.match(on, /<input type="checkbox" class="review-tag__input" checked=""\/>/);
    assert.match(on, /<span class="review-tag__mark" aria-hidden="true"><svg/);
  });
});

describe("review tag wrapping CSS (item 23)", () => {
  it("lets long labels wrap inside the pill with padding, never overflow", () => {
    const body = rule(".review-tag");
    for (const decl of [
      "white-space: normal",
      "overflow-wrap: anywhere",
      "max-width: 100%",
      "min-width: 0",
      "padding: 0.3rem 0.75rem",
      "flex-direction: row",
    ]) {
      assert.ok(body.includes(decl), `.review-tag missing ${decl}`);
    }
    assert.doesNotMatch(body, /nowrap|(^|\s)(max-)?height:|999px|overflow: hidden/);
    assert.match(rule(".review-tag-list"), /flex-wrap: wrap/);
    assert.match(rule(".review-tag__count"), /white-space: nowrap/);
    assert.match(rule(".review-tag__text"), /min-width: 0/);
  });

  it("scopes review-list row styles to direct children so they no longer hit the tag <li>s", () => {
    assert.doesNotMatch(css, /\.review-list li\s*\{/);
    assert.match(css, /\.review-list > li\s*\{/);
  });

  it("form pills beat `.stack-form label` (column) with a more specific row rule", () => {
    assert.match(rule(".review-tag-picker .review-tag--selectable"), /flex-direction: row/);
    assert.doesNotMatch(css, /\.tag-chip\b/);
  });
});
