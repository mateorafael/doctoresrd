import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  radiusMilesForApi,
  searchOriginFromGeo,
  shouldBlockSearchForMissingGeo,
} from "./searchPolicy";
import { SEARCH_RADIUS_UNLIMITED_MILES } from "./searchRadius";

describe("searchOriginFromGeo", () => {
  it("uses coords and applies radius when geo is ok", () => {
    const origin = searchOriginFromGeo({
      status: "ok",
      lat: 18.47,
      lng: -69.94,
    });
    assert.equal(origin.lat, 18.47);
    assert.equal(origin.lng, -69.94);
    assert.equal(origin.applyRadius, true);
    assert.equal(origin.locationNoteKey, "locationUsing");
  });

  it("does not apply radius when geo is denied (nationwide)", () => {
    const origin = searchOriginFromGeo({ status: "denied" });
    assert.equal(origin.lat, undefined);
    assert.equal(origin.lng, undefined);
    assert.equal(origin.applyRadius, false);
    assert.equal(origin.locationNoteKey, "locationDenied");
  });

  it("does not apply radius when geo is unavailable or unsupported", () => {
    assert.equal(
      searchOriginFromGeo({ status: "unavailable" }).applyRadius,
      false
    );
    assert.equal(
      searchOriginFromGeo({ status: "unsupported" }).applyRadius,
      false
    );
  });
});

describe("shouldBlockSearchForMissingGeo", () => {
  it("never blocks when geo is missing and city is empty", () => {
    assert.equal(
      shouldBlockSearchForMissingGeo({ city: "", geoOk: false }),
      false
    );
    assert.equal(
      shouldBlockSearchForMissingGeo({ city: "   ", geoOk: false }),
      false
    );
  });

  it("never blocks when geo is ok", () => {
    assert.equal(
      shouldBlockSearchForMissingGeo({ city: "", geoOk: true }),
      false
    );
  });
});

describe("radiusMilesForApi", () => {
  it("preserves unlimited sentinel 0 (Sin límite) when radius applies", () => {
    assert.equal(
      radiusMilesForApi(SEARCH_RADIUS_UNLIMITED_MILES, true),
      0
    );
    assert.equal(radiusMilesForApi(0, true), 0);
  });

  it("omits radius when geo coords are absent", () => {
    assert.equal(radiusMilesForApi(5, false), undefined);
    assert.equal(radiusMilesForApi(0, false), undefined);
  });

  it("passes finite presets when radius applies", () => {
    assert.equal(radiusMilesForApi(5, true), 5);
    assert.equal(radiusMilesForApi(100, true), 100);
  });
});
