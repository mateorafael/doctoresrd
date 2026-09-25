import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  emptyLocationDraft,
  hasMapCoords,
  locationApiErrorKey,
  locationDraftFrom,
  locationDraftToPayload,
  splitCoordPair,
} from "./locationDraft";
import { dict } from "../i18n/dict";

const draft = (over: Partial<ReturnType<typeof emptyLocationDraft>>) => ({ ...emptyLocationDraft(), ...over });

describe("consultorio draft → payload (item 14)", () => {
  it("name + address alone is enough; no coordinates is not an error", () => {
    const r = locationDraftToPayload(draft({ name: " Consultorio ", address: " Calle El Conde 55 " }));
    assert.ok(r.ok);
    assert.equal(r.hasCoords, false);
    assert.deepEqual(r.payload, {
      name: "Consultorio",
      address: "Calle El Conde 55",
      city: "",
      phone: null,
      lat: null,
      lng: null,
    });
    // null (not undefined) so JSON keeps the keys and an edit really clears the pin.
    assert.match(JSON.stringify(r.payload), /"lat":null,"lng":null/);
  });

  it("missing name or address points at the field with a clear message", () => {
    const n = locationDraftToPayload(draft({ address: "X" }));
    assert.deepEqual(n, { ok: false, errorKey: "locationErrRequired", field: "name" });
    const a = locationDraftToPayload(draft({ name: "X", address: "   " }));
    assert.deepEqual(a, { ok: false, errorKey: "locationErrRequired", field: "address" });
  });

  it("parses coordinates, comma decimals and a pasted 'lat, lng' pair", () => {
    const r1 = locationDraftToPayload(draft({ name: "A", address: "B", lat: "18.4725", lng: "-69.9392" }));
    assert.ok(r1.ok && r1.hasCoords && r1.payload.lat === 18.4725 && r1.payload.lng === -69.9392);
    const r2 = locationDraftToPayload(draft({ name: "A", address: "B", lat: "18,5", lng: "-69,9" }));
    assert.ok(r2.ok && r2.payload.lat === 18.5 && r2.payload.lng === -69.9);
    const r3 = locationDraftToPayload(draft({ name: "A", address: "B", lat: "18.4725, -69.9392" }));
    assert.ok(r3.ok && r3.payload.lat === 18.4725 && r3.payload.lng === -69.9392);
    assert.deepEqual(splitCoordPair("(18.47 -69.93)"), ["18.47", "-69.93"]);
    assert.equal(splitCoordPair("18.47"), null);
  });

  it("half or invalid coordinates are reported, never silently dropped", () => {
    assert.deepEqual(locationDraftToPayload(draft({ name: "A", address: "B", lat: "18.4" })), {
      ok: false,
      errorKey: "locationErrCoordsIncomplete",
      field: "lng",
    });
    assert.deepEqual(locationDraftToPayload(draft({ name: "A", address: "B", lng: "-69" })), {
      ok: false,
      errorKey: "locationErrCoordsIncomplete",
      field: "lat",
    });
    for (const [lat, lng, field] of [["abc", "-69", "lat"], ["95", "-69", "lat"], ["18", "-181", "lng"]] as const) {
      assert.deepEqual(locationDraftToPayload(draft({ name: "A", address: "B", lat, lng })), {
        ok: false,
        errorKey: "locationErrCoordsInvalid",
        field,
      });
    }
  });

  it("edit draft round-trips a saved consultorio", () => {
    const d = locationDraftFrom({ name: "N", address: "A", city: undefined, lat: 18.1, lng: -69.2 });
    assert.deepEqual(d, { name: "N", address: "A", city: "", phone: "", lat: "18.1", lng: "-69.2" });
    assert.equal(hasMapCoords({ lat: 18.1, lng: -69.2 }), true);
    assert.equal(hasMapCoords({}), false);
  });

  it("maps API failures to Spanish/English messages (no silent or English-only errors)", () => {
    assert.equal(locationApiErrorKey({ status: 400, code: "LOCATION_FIELDS_REQUIRED" }, "save"), "locationErrRequired");
    assert.equal(locationApiErrorKey({ status: 400, code: "LOCATION_INVALID_COORDS" }, "save"), "locationErrCoordsInvalid");
    assert.equal(locationApiErrorKey({ status: 400, code: "LOCATION_COORDS_INCOMPLETE" }, "save"), "locationErrCoordsIncomplete");
    assert.equal(locationApiErrorKey({ status: 404, code: "LOCATION_NOT_FOUND" }, "remove"), "locationErrNotFound");
    assert.equal(locationApiErrorKey({ status: 0, code: "NETWORK_ERROR" }, "save"), "locationErrNetwork");
    assert.equal(locationApiErrorKey({ status: 401, code: "UNAUTHORIZED" }, "save"), "locationErrSession");
    assert.equal(locationApiErrorKey({ status: 500 }, "save"), "locationErrSave");
    assert.equal(locationApiErrorKey(undefined, "remove"), "locationErrRemove");
    for (const key of [
      "locationErrRequired",
      "locationErrCoordsIncomplete",
      "locationErrCoordsInvalid",
      "locationErrNotFound",
      "locationErrNetwork",
      "locationErrSession",
      "locationErrSave",
      "locationErrRemove",
      "locationAddedNoCoords",
    ] as const) {
      assert.ok(dict.es[key] && dict.en[key] && (dict.es[key] as string) !== (dict.en[key] as string), key);
    }
    assert.match(dict.es.locationAddedNoCoords, /búsquedas por distancia/);
  });
});
