import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { emptyLocationDraft, locationDraftToPayload } from "./locationDraft";
import {
  DR_DEFAULT_VIEW,
  applyGeocodeMatch,
  draftPin,
  geocodeErrorKey,
  geocodeQuery,
  isAmbiguous,
  mapClickToPin,
  pinMarkerHandlers,
  planGeocodeOutcome,
  withPin,
  withoutPin,
  type GeocodeMatch,
} from "./locationPin";
import { dict } from "../i18n/dict";

/** Item 19: consultorio address → map pin (geocode + draggable Leaflet marker). */

const draft = (over: Partial<ReturnType<typeof emptyLocationDraft>> = {}) => ({
  ...emptyLocationDraft(),
  name: "Clínica",
  address: "Av. Winston Churchill 1099",
  ...over,
});

const embassies: GeocodeMatch[] = [
  { label: "Embajada de Canadá, 1099, Avenida Winston Churchill", lat: 18.4696189, lng: -69.9394064 },
  { label: "Embajada de Japón, 1099, Avenida Winston Churchill", lat: 18.4698527, lng: -69.9394493 },
];
const conde: GeocodeMatch[] = [
  { label: "Calle El Conde, San Lázaro, Zona Colonial", lat: 18.4728819, lng: -69.8870438 },
  { label: "Calle El Conde, Los Alcarrizos", lat: 18.5210, lng: -70.0150 },
];

describe("geocode query", () => {
  it("joins address + optional city/sector; too-short addresses aren't looked up", () => {
    assert.equal(geocodeQuery(draft({ city: "Santo Domingo" })), "Av. Winston Churchill 1099, Santo Domingo");
    assert.equal(geocodeQuery(draft({ city: "" })), "Av. Winston Churchill 1099");
    assert.equal(geocodeQuery(draft({ address: "Churchill 1099, Santo Domingo", city: "santo domingo" })), "Churchill 1099, Santo Domingo");
    assert.equal(geocodeQuery(draft({ address: "  Av.  " })), null);
  });
});

describe("picking a geocoding result", () => {
  it("sets the draft coordinates (and they save)", () => {
    const next = applyGeocodeMatch(draft(), embassies[0]!);
    assert.equal(next.lat, "18.469619");
    assert.equal(next.lng, "-69.939406");
    assert.equal(next.name, "Clínica");
    const saved = locationDraftToPayload(next);
    assert.ok(saved.ok && saved.hasCoords);
    assert.equal(saved.ok && saved.payload.lat, 18.469619);
    assert.deepEqual(draftPin(next), { lat: 18.469619, lng: -69.939406 });
  });

  it("one place (even with several labels) is placed automatically", () => {
    assert.equal(isAmbiguous(embassies), false);
    assert.deepEqual(planGeocodeOutcome(embassies, { pinLocked: false }), { status: "placed", match: embassies[0] });
  });

  it("clearly different places → the doctor chooses (max 5)", () => {
    assert.equal(isAmbiguous(conde), true);
    const many = Array.from({ length: 8 }, (_, i) => ({ label: `Calle ${i}`, lat: 18 + i * 0.1, lng: -70 }));
    const plan = planGeocodeOutcome(many, { pinLocked: false });
    assert.equal(plan.status, "choices");
    assert.equal(plan.status === "choices" && plan.choices.length, 5);
    assert.deepEqual(planGeocodeOutcome(conde, { pinLocked: false }), { status: "choices", choices: conde });
  });

  it("a hand-placed pin is never moved automatically, only a suggestion is offered", () => {
    assert.deepEqual(planGeocodeOutcome(embassies, { pinLocked: true }), { status: "choices", choices: [embassies[0]] });
  });

  it("nothing found → manual pin", () => {
    assert.deepEqual(planGeocodeOutcome([], { pinLocked: false }), { status: "none" });
  });
});

describe("dragging / clicking the map", () => {
  it("dragging the marker updates the coordinates", () => {
    let d = applyGeocodeMatch(draft(), embassies[0]!);
    const handlers = pinMarkerHandlers((lat, lng) => {
      d = withPin(d, lat, lng);
    });
    handlers.dragend({ target: { getLatLng: () => ({ lat: 18.4701234567, lng: -69.9401 }) } });
    assert.equal(d.lat, "18.470123");
    assert.equal(d.lng, "-69.940100");
    assert.deepEqual(draftPin(d), { lat: 18.470123, lng: -69.9401 });
  });

  it("clicking the map moves the pin; longitudes from a wrapped world are normalized", () => {
    let d = draft();
    assert.equal(draftPin(d), null);
    mapClickToPin((lat, lng) => {
      d = withPin(d, lat, lng);
    })({ latlng: { lat: 19.45, lng: -70.69 + 360 } });
    assert.deepEqual(draftPin(d), { lat: 19.45, lng: -70.69 });
  });

  it("removing the pin clears the coordinates (saved without map location)", () => {
    const d = withoutPin(withPin(draft(), 18.47, -69.94));
    assert.equal(draftPin(d), null);
    const saved = locationDraftToPayload(d);
    assert.ok(saved.ok && !saved.hasCoords);
  });

  it("the pin also follows typed/pasted manual coordinates", () => {
    assert.deepEqual(draftPin({ lat: "18.4725, -69.9392", lng: "" }), { lat: 18.4725, lng: -69.9392 });
    assert.equal(draftPin({ lat: "18.47", lng: "" }), null);
    assert.equal(draftPin({ lat: "95", lng: "-69" }), null);
  });

  it("default view is the Dominican Republic", () => {
    const { lat, lng } = DR_DEFAULT_VIEW.center;
    assert.ok(lat > 17.5 && lat < 20 && lng > -72 && lng < -68.3);
  });
});

describe("geocode errors", () => {
  it("map to Spanish messages that ask for a manual pin", () => {
    assert.equal(geocodeErrorKey({ status: 502, code: "GEOCODE_UNAVAILABLE" }), "geocodeErrUnavailable");
    assert.equal(geocodeErrorKey({ status: 0, code: "NETWORK_ERROR" }), "geocodeErrUnavailable");
    assert.equal(geocodeErrorKey({ status: 429, code: "GEOCODE_RATE_LIMITED" }), "geocodeErrBusy");
    assert.equal(geocodeErrorKey({ status: 503, code: "GEOCODE_BUSY" }), "geocodeErrBusy");
    assert.equal(geocodeErrorKey({ status: 401 }), "locationErrSession");
    assert.match(dict.es.geocodeNone, /Coloca el pin manualmente/);
    assert.match(dict.es.geocodeErrUnavailable, /Coloca el pin manualmente/);
    for (const k of ["geocodeNone", "geocodeErrUnavailable", "geocodeErrBusy", "manualCoordsToggle", "locationNoPinHint"] as const) {
      assert.ok(dict.en[k], `en.${k}`);
    }
  });
});
