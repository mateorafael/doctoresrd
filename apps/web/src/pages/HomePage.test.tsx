import { beginLatestRequest } from "../utils/latestRequest";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../i18n/context";
import { dict } from "../i18n/dict";
import { HomePage } from "./HomePage";

const html = renderToStaticMarkup(
  createElement(MemoryRouter, null, createElement(I18nProvider, null, createElement(HomePage)))
);

describe("HomePage before any search (item 21: the search box alone)", () => {
  it("keeps a visually-hidden h1 for screen readers / SEO", () => {
    assert.match(html, /<h1 class="visually-hidden">Buscar médicos en República Dominicana<\/h1>/);
    assert.equal(dict.en.searchTitle, "Search doctors in the Dominican Republic");
  });

  it("renders the search card with Buscar / Limpiar in the idle (centered) layout", () => {
    assert.match(html, /class="page home-page home-page--idle"/);
    assert.match(html, /<form class="filters card">/);
    assert.match(html, /<button type="submit" class="btn btn-primary">Buscar<\/button>/);
    assert.match(html, />Limpiar<\/button>/);
  });

  it("has no intro text above or marketing block below the card", () => {
    for (const gone of [
      "Encuentra y reserva médicos",
      "Al buscar, te pediremos permiso",
      "Encuentra tu médico en República Dominicana",
      "Pulsa Buscar para usar tu ubicación",
      "home-hero",
      "✚",
    ]) {
      assert.ok(!html.includes(gone), `unexpected: ${gone}`);
    }
    assert.doesNotMatch(html, /<h2/);
    assert.doesNotMatch(html, /<ul/);
  });

  it("dropped the unused intro / hero strings in both languages", () => {
    for (const lang of ["es", "en"] as const) {
      const keys = Object.keys(dict[lang]);
      for (const k of ["tagline", "locationPromptHint", "homeHeroTitle", "homeHeroLead", "homeHeroHint"]) {
        assert.ok(!keys.includes(k), `${lang}.${k} should be gone`);
      }
      assert.ok(!keys.some((k) => k.startsWith("homeHero")));
    }
  });

  it("shows the hero typewriter with all phrases in its aria-label (aria-live off)", async () => {
    const { TYPEWRITER_PHRASES, HOLD_MS, TYPE_MS, ERASE_MS } = await import("../components/HeroTypewriter");
    assert.match(html, /<p class="hero-typer" aria-label="Historial y récords médicos\. Perfil médico profesional\. Perfil de laboratorios y farmacias\. Prescripciones\. Órdenes de laboratorio\. No importa en dónde estés\." aria-live="off"/);
    assert.deepEqual([...TYPEWRITER_PHRASES.es], ["Historial y récords médicos.", "Perfil médico profesional.", "Perfil de laboratorios y farmacias.", "Prescripciones.", "Órdenes de laboratorio.", "No importa en dónde estés."]);
    assert.deepEqual([...TYPEWRITER_PHRASES.en], ["Medical history and records.", "Professional doctor profile.", "Lab and pharmacy profiles.", "Prescriptions.", "Lab orders.", "No matter where you are."]);
    assert.equal(TYPEWRITER_PHRASES.en.at(-1), "No matter where you are.");
    assert.equal(TYPEWRITER_PHRASES.en[0], "Medical history and records.");
    for (const l of ["es", "en"] as const) for (const p of TYPEWRITER_PHRASES[l]) assert.ok(p.endsWith("."), p);
    assert.equal(HOLD_MS, 1000);
    assert.ok(TYPE_MS >= 40 && TYPE_MS <= 60 && ERASE_MS >= 25 && ERASE_MS <= 35);
  });
});

it("older search completion cannot overwrite a newer response or survive clearing", async () => {
  const generation = { current: 0 };
  let value = "";
  let resolve!: () => void;
  const old = beginLatestRequest(generation);
  const response = new Promise<void>((done) => { resolve = done; }).then(() => { if (old()) value = "old"; });
  const current = beginLatestRequest(generation);
  if (current()) value = "new";
  resolve(); await response;
  assert.equal(value, "new");
  generation.current++;
  assert.equal(current(), false);
});
