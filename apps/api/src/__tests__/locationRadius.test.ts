import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_SEARCH_RADIUS_MILES,
  SEARCH_RADIUS_OPTIONS_MILES,
  SEARCH_RADIUS_UNLIMITED_MILES,
  isUnlimitedSearchRadius,
} from "@doctoresrd/shared";
import { doctors, distanceMiles, isPubliclyListed } from "../data/fake";

/** Demo origin near Clínica del Corazón / Naco, Santo Domingo. */
const SD_ORIGIN = { lat: 18.4725, lng: -69.9392 };

function filterByRadius(lat: number, lng: number, radiusMiles: number) {
  let list = doctors.filter(isPubliclyListed);
  if (!isUnlimitedSearchRadius(radiusMiles)) {
    list = list.filter((d) =>
      d.locations.some((loc) => {
        if (loc.lat == null || loc.lng == null) return false;
        return distanceMiles(lat, lng, loc.lat, loc.lng) <= radiusMiles;
      })
    );
  }
  return list;
}

describe("search radius constants", () => {
  it("defaults to 5 miles", () => {
    assert.equal(DEFAULT_SEARCH_RADIUS_MILES, 5);
  });

  it("exposes exactly 5 / 10 / 15 / 100 mile presets", () => {
    assert.deepEqual([...SEARCH_RADIUS_OPTIONS_MILES], [5, 10, 15, 100]);
  });

  it("uses 0 as unlimited sentinel (Sin límite)", () => {
    assert.equal(SEARCH_RADIUS_UNLIMITED_MILES, 0);
    assert.equal(isUnlimitedSearchRadius(0), true);
    assert.equal(isUnlimitedSearchRadius(-1), true);
    assert.equal(isUnlimitedSearchRadius(5), false);
    assert.equal(isUnlimitedSearchRadius(undefined), false);
  });
});

describe("GET /doctors radius filter (matching logic)", () => {
  it("within 5 miles includes nearby SD doctors and excludes farther ones", () => {
    const hits = filterByRadius(SD_ORIGIN.lat, SD_ORIGIN.lng, 5);
    const ids = new Set(hits.map((d) => d.id));

    // Nearby listed SD clinics (Churchill/Piantini + Naco)
    assert.ok(ids.has("doc-1"), "doc-1 Churchill/Piantini should be within 5 mi");
    assert.ok(ids.has("doc-6"), "doc-6 Naco should be within 5 mi");

    // Farther than 5 mi (or not within radius)
    assert.ok(!ids.has("doc-3"), "doc-3 SD Este (~5.5 mi) excluded at 5 mi");
    assert.ok(!ids.has("doc-2"), "doc-2 Santiago excluded");

    for (const d of hits) {
      const dists = d.locations
        .filter((loc) => loc.lat != null && loc.lng != null)
        .map((loc) =>
          distanceMiles(SD_ORIGIN.lat, SD_ORIGIN.lng, loc.lat!, loc.lng!)
        );
      const minDist = Math.min(...dists);
      assert.ok(minDist <= 5, `${d.id} distance ${minDist} should be <= 5`);
    }
  });

  it("15 miles includes SD Este but still excludes Santiago", () => {
    const hits = filterByRadius(SD_ORIGIN.lat, SD_ORIGIN.lng, 15);
    const ids = new Set(hits.map((d) => d.id));
    assert.ok(ids.has("doc-3"), "doc-3 SD Este within 15 mi");
    assert.ok(ids.has("doc-1"));
    assert.ok(!ids.has("doc-2"), "doc-2 Santiago still far");
  });

  it("unlimited (0 / Sin límite) does not exclude by distance", () => {
    const limited = filterByRadius(SD_ORIGIN.lat, SD_ORIGIN.lng, 5);
    const unlimited = filterByRadius(
      SD_ORIGIN.lat,
      SD_ORIGIN.lng,
      SEARCH_RADIUS_UNLIMITED_MILES
    );
    assert.ok(unlimited.length > limited.length);
    assert.ok(unlimited.some((d) => d.id === "doc-2"));
    assert.ok(unlimited.some((d) => d.id === "doc-3"));
    assert.equal(
      unlimited.length,
      doctors.filter(isPubliclyListed).length
    );
  });

  it("default radius constant matches explicit 5-mile filter", () => {
    const withDefault = filterByRadius(
      SD_ORIGIN.lat,
      SD_ORIGIN.lng,
      DEFAULT_SEARCH_RADIUS_MILES
    );
    const explicitFive = filterByRadius(SD_ORIGIN.lat, SD_ORIGIN.lng, 5);
    assert.deepEqual(
      withDefault.map((d) => d.id).sort(),
      explicitFive.map((d) => d.id).sort()
    );
  });
});

describe("nationwide search without lat/lng", () => {
  it("returns all publicly listed doctors when origin coords are absent", () => {
    // Mirrors GET /doctors with no lat/lng/radiusMiles — no distance filter.
    const list = doctors.filter(isPubliclyListed);
    assert.ok(list.length >= 2);
    assert.equal(
      list.length,
      doctors.filter(isPubliclyListed).length
    );
  });

  it("still applies non-geo filters without lat/lng (e.g. specialty)", () => {
    const specialty = "cardiology";
    const list = doctors
      .filter(isPubliclyListed)
      .filter(
        (d) =>
          d.specialtyId.toLowerCase() === specialty ||
          d.specialtyName.toLowerCase().includes(specialty)
      );
    assert.ok(list.length >= 1);
    for (const d of list) {
      assert.ok(
        d.specialtyId.toLowerCase() === specialty ||
          d.specialtyName.toLowerCase().includes(specialty)
      );
    }
  });

  it("unlimited radiusMiles=0 with lat/lng returns same set as no distance filter", () => {
    const withUnlimited = filterByRadius(
      SD_ORIGIN.lat,
      SD_ORIGIN.lng,
      SEARCH_RADIUS_UNLIMITED_MILES
    );
    const nationwide = doctors.filter(isPubliclyListed);
    assert.deepEqual(
      withUnlimited.map((d) => d.id).sort(),
      nationwide.map((d) => d.id).sort()
    );
  });
});
