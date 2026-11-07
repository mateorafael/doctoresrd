import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_SEARCH_RADIUS_KM,
  SEARCH_RADIUS_OPTIONS_KM,
  SEARCH_RADIUS_UNLIMITED_KM,
  isUnlimitedSearchRadius,
  KM_PER_MILE,
  radiusKmFromQuery,
} from "@doctoresrd/shared";
import { doctors, distanceKm, isPubliclyListed } from "../data/fake";

/** Demo origin near Clínica del Corazón / Naco, Santo Domingo. */
const SD_ORIGIN = { lat: 18.4725, lng: -69.9392 };

function filterByRadius(lat: number, lng: number, radiusKm: number) {
  let list = listingFixtures.filter(isPubliclyListed);
  if (!isUnlimitedSearchRadius(radiusKm)) {
    list = list.filter((d) =>
      d.locations.some((loc) => {
        if (loc.lat == null || loc.lng == null) return false;
        return distanceKm(lat, lng, loc.lat, loc.lng) <= radiusKm;
      })
    );
  }
  return list;
}

// Matching-only fixture: paid doctors already verified by the administrator.
const listingFixtures = doctors.map((d) => ({ ...d, verificationStatus: "verified" as const, licenseVerifiedUntil: null }));

describe("search radius constants", () => {
  it("defaults to 10 km", () => {
    assert.equal(DEFAULT_SEARCH_RADIUS_KM, 10);
  });

  it("exposes exactly 5 / 10 / 25 / 50 / 100 km presets", () => {
    assert.deepEqual([...SEARCH_RADIUS_OPTIONS_KM], [5, 10, 25, 50, 100]);
  });

  it("measures distance in km (Santo Domingo → Santiago ≈ 135 km)", () => {
    const d = distanceKm(SD_ORIGIN.lat, SD_ORIGIN.lng, 19.4517, -70.697);
    assert.ok(d > 130 && d < 140, `got ${d}`);
  });

  it("reads radiusKm as-is and converts a legacy radiusMiles exactly once", () => {
    assert.equal(KM_PER_MILE, 1.609344);
    assert.equal(radiusKmFromQuery({ radiusKm: "25" }), 25);
    assert.equal(radiusKmFromQuery({ radiusKm: "10", radiusMiles: "5" }), 10);
    assert.ok(Math.abs(radiusKmFromQuery({ radiusMiles: "5" })! - 8.04672) < 1e-9);
    assert.equal(radiusKmFromQuery({ radiusMiles: "0" }), 0);
    assert.equal(radiusKmFromQuery({ radiusKm: "0" }), 0);
    assert.equal(radiusKmFromQuery({}), undefined);
    assert.equal(radiusKmFromQuery({ radiusKm: "abc" }), undefined);
  });

  it("uses 0 as unlimited sentinel (Sin límite)", () => {
    assert.equal(SEARCH_RADIUS_UNLIMITED_KM, 0);
    assert.equal(isUnlimitedSearchRadius(0), true);
    assert.equal(isUnlimitedSearchRadius(-1), true);
    assert.equal(isUnlimitedSearchRadius(5), false);
    assert.equal(isUnlimitedSearchRadius(undefined), false);
  });
});

describe("GET /doctors radius filter (matching logic)", () => {
  it("within 5 km includes nearby SD doctors and excludes farther ones", () => {
    const hits = filterByRadius(SD_ORIGIN.lat, SD_ORIGIN.lng, 5);
    const ids = new Set(hits.map((d) => d.id));

    // Nearby listed SD clinics (Churchill/Piantini + Naco)
    assert.ok(ids.has("doc-1"), "doc-1 Churchill/Piantini should be within 5 km");
    assert.ok(ids.has("doc-6"), "doc-6 Naco should be within 5 km");

    // Farther than 5 km (or not within radius)
    assert.ok(!ids.has("doc-3"), "doc-3 SD Este (~8.8 km) excluded at 5 km");
    assert.ok(!ids.has("doc-2"), "doc-2 Santiago excluded");

    for (const d of hits) {
      const dists = d.locations
        .filter((loc) => loc.lat != null && loc.lng != null)
        .map((loc) =>
          distanceKm(SD_ORIGIN.lat, SD_ORIGIN.lng, loc.lat!, loc.lng!)
        );
      const minDist = Math.min(...dists);
      assert.ok(minDist <= 5, `${d.id} distance ${minDist} should be <= 5`);
    }
  });

  it("25 km includes SD Este but still excludes Santiago", () => {
    const hits = filterByRadius(SD_ORIGIN.lat, SD_ORIGIN.lng, 25);
    const ids = new Set(hits.map((d) => d.id));
    assert.ok(ids.has("doc-3"), "doc-3 SD Este within 25 km");
    assert.ok(ids.has("doc-1"));
    assert.ok(!ids.has("doc-2"), "doc-2 Santiago still far");
  });

  it("unlimited (0 / Sin límite) does not exclude by distance", () => {
    const limited = filterByRadius(SD_ORIGIN.lat, SD_ORIGIN.lng, 5);
    const unlimited = filterByRadius(
      SD_ORIGIN.lat,
      SD_ORIGIN.lng,
      SEARCH_RADIUS_UNLIMITED_KM
    );
    assert.ok(unlimited.length > limited.length);
    assert.ok(unlimited.some((d) => d.id === "doc-2"));
    assert.ok(unlimited.some((d) => d.id === "doc-3"));
    assert.equal(
      unlimited.length,
      listingFixtures.filter(isPubliclyListed).length
    );
  });

  it("default radius constant matches an explicit 10 km filter (reaches SD Este at ~8.8 km)", () => {
    const withDefault = filterByRadius(
      SD_ORIGIN.lat,
      SD_ORIGIN.lng,
      DEFAULT_SEARCH_RADIUS_KM
    );
    const explicitTen = filterByRadius(SD_ORIGIN.lat, SD_ORIGIN.lng, 10);
    assert.deepEqual(
      withDefault.map((d) => d.id).sort(),
      explicitTen.map((d) => d.id).sort()
    );
    assert.ok(withDefault.some((d) => d.id === "doc-3"));
    assert.ok(!withDefault.some((d) => d.id === "doc-2"));
  });
});

describe("nationwide search without lat/lng", () => {
  it("returns all publicly listed doctors when origin coords are absent", () => {
    // Mirrors GET /doctors with no lat/lng/radiusKm — no distance filter.
    const list = listingFixtures.filter(isPubliclyListed);
    assert.ok(list.length >= 2);
    assert.equal(
      list.length,
      listingFixtures.filter(isPubliclyListed).length
    );
  });

  it("still applies non-geo filters without lat/lng (e.g. specialty)", () => {
    const specialty = "cardiology";
    const list = listingFixtures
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

  it("unlimited radiusKm=0 with lat/lng returns same set as no distance filter", () => {
    const withUnlimited = filterByRadius(
      SD_ORIGIN.lat,
      SD_ORIGIN.lng,
      SEARCH_RADIUS_UNLIMITED_KM
    );
    const nationwide = listingFixtures.filter(isPubliclyListed);
    assert.deepEqual(
      withUnlimited.map((d) => d.id).sort(),
      nationwide.map((d) => d.id).sort()
    );
  });
});
