import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../i18n/context";
import { LocationsEditorView, type LocationService } from "./LocationsEditorView";
import type { PracticeLocation } from "../types";

/**
 * Item 14: "Agregar consultorio no funciona". The editor was a <form> nested
 * inside the profile <form>; Chrome stops a nested form's submit event at the
 * outer form, so React's onSubmit never ran and the click reloaded the page.
 */

const service: LocationService = {
  create: async () => {
    throw new Error("not called");
  },
  update: async () => {
    throw new Error("not called");
  },
  remove: async () => undefined,
  locate: async () => ({ status: "unsupported" }),
};

const locs: PracticeLocation[] = [
  { id: "loc-1", doctorId: "doc-1", name: "Clínica del Corazón", address: "Av. Churchill 1099", lat: 18.47, lng: -69.93 },
  { id: "loc-9", doctorId: "doc-1", name: "Sin Pin", address: "Calle 1" },
];

function render(el: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(I18nProvider, null, el));
}

describe("LocationsEditorView", () => {
  const html = render(createElement(LocationsEditorView, { locations: locs, onChange: () => {}, service }));

  it("renders no <form> of its own, so it can't nest inside the profile form", () => {
    assert.doesNotMatch(html, /<form/);
    const inForm = render(
      createElement("form", null, createElement(LocationsEditorView, { locations: locs, onChange: () => {}, service }))
    );
    assert.equal((inForm.match(/<form/g) ?? []).length, 1);
  });

  it("the add button is a plain button (not a submit)", () => {
    const btn = html.match(/<button[^>]*data-action="save-location"[^>]*>([^<]*)<\/button>/);
    assert.ok(btn, "save button rendered");
    assert.match(btn[0], /type="button"/);
    assert.equal(btn[1], "Agregar consultorio");
    assert.doesNotMatch(html, /type="submit"/);
  });

  it("only name and address are marked required; coordinates are optional with a distance-search notice", () => {
    assert.equal((html.match(/aria-required="true"/g) ?? []).length, 2);
    assert.match(html, /data-field="name"[^>]*aria-required="true"|aria-required="true"[^>]*data-field="name"/);
    assert.match(html, /Ciudad o sector \(opcional\)/);
    assert.match(html, /Sin pin en el mapa el consultorio se guarda igual/);
    assert.match(html, /Usar mi ubicación actual/);
  });

  it("item 19: shows the map area and tucks lat/lng under a closed disclosure", () => {
    assert.match(html, /class="location-map location-map--loading"/);
    assert.match(html, /Ubicación en el mapa/);
    const details = html.match(/<details class="location-manual-coords"([^>]*)>([\s\S]*?)<\/details>/);
    assert.ok(details, "manual coordinates disclosure rendered");
    assert.doesNotMatch(details[1]!, /open/, "closed by default");
    assert.match(details[2]!, /Ajustar coordenadas manualmente/);
    assert.match(details[2]!, /data-field="lat"/);
    assert.match(details[2]!, /data-field="lng"/);
    // Nothing coordinate-related outside the disclosure except the map.
    const outside = html.replace(details[0], "");
    assert.doesNotMatch(outside, /data-field="lat"|data-field="lng"/);
  });

  it("item 19: editing a consultorio with coordinates has a pin (no 'sin pin' notice, Quitar pin shown)", () => {
    const withPin = render(
      createElement(LocationsEditorView, {
        locations: locs,
        onChange: () => {},
        service,
        initialDraft: { name: "Clínica", address: "Av. Churchill 1099", city: "", phone: "", lat: "18.47", lng: "-69.93" },
      })
    );
    assert.doesNotMatch(withPin, /Sin pin en el mapa/);
    assert.match(withPin, /Quitar pin/);
  });

  it("flags consultorios without a map location", () => {
    const withoutPin = html.split('data-location-id="loc-9"')[1]!.split("</li>")[0]!;
    assert.match(withoutPin, /Sin ubicación en el mapa/);
    const withPin = html.split('data-location-id="loc-1"')[1]!.split("</li>")[0]!;
    assert.doesNotMatch(withPin, /Sin ubicación en el mapa/);
  });
});

describe("DoctorAreaPage", () => {
  it("renders <LocationsEditor> outside the profile <form>", () => {
    const src = readFileSync(new URL("../pages/DoctorAreaPage.tsx", import.meta.url), "utf8");
    const at = src.indexOf("<LocationsEditor");
    assert.ok(at > 0);
    const before = src.slice(0, at);
    const opens = (before.match(/<form[\s>]/g) ?? []).length;
    const closes = (before.match(/<\/form>/g) ?? []).length;
    assert.equal(opens, closes, "every <form> before <LocationsEditor> is closed");
  });
});
