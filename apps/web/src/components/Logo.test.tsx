import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { BRAND_NAME, Logo, Wordmark } from "./Logo";

const render = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el);

describe("Logo / Wordmark (item 17: orange RD)", () => {
  it("renders 'Doctores' and 'RD' as separately styled parts", () => {
    const html = render(createElement(Wordmark));
    assert.match(html, /<span class="wordmark__doctores">Doctores<\/span><span class="wordmark__rd">RD<\/span>/);
    assert.match(html, /^<span class="wordmark">/);
  });

  it("hides the split from screen readers and exposes one 'DoctoresRD'", () => {
    const html = render(createElement(Wordmark));
    assert.match(html, /<span class="visually-hidden">DoctoresRD<\/span>/);
    assert.match(html, /<span class="wordmark__text" aria-hidden="true">/);
    assert.equal(BRAND_NAME, "DoctoresRD");
  });

  it("has an on-dark variant (lighter orange via CSS class)", () => {
    const html = render(createElement(Wordmark, { onDark: true }));
    assert.match(html, /class="wordmark wordmark--on-dark"/);
  });

  it("header logo links home with aria-label DoctoresRD and keeps the orange + mark", () => {
    const html = render(createElement(MemoryRouter, null, createElement(Logo, { to: "/" })));
    assert.match(html, /<a class="logo" aria-label="DoctoresRD" href="\/"[^>]*>/);
    assert.match(html, /<span class="logo-mark" aria-hidden="true">\+<\/span>/);
    assert.match(html, /wordmark__rd">RD</);
  });

  it("admin logo is a plain span with the suffix after the wordmark", () => {
    const html = render(createElement(Logo, { suffix: "· Administración de médicos" }));
    assert.match(html, /^<span class="logo">/);
    assert.match(html, /wordmark__rd">RD<\/span><\/span><\/span><span class="logo-suffix"> · Administración de médicos<\/span>/);
    assert.doesNotMatch(html, /<a /);
  });
});
