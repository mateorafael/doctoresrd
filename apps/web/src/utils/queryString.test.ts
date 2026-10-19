import assert from "node:assert/strict";
import { describe, it } from "node:test";

/** Mirrors apps/web/src/api/client.ts qs — keep 0 for unlimited radius. */
function qs(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

describe("search query string (radiusKm=0)", () => {
  it("includes radiusKm=0 (Sin límite) instead of dropping falsy 0", () => {
    const s = qs({
      lat: 18.47,
      lng: -69.94,
      radiusKm: 0,
    });
    assert.match(s, /radiusKm=0/);
    assert.match(s, /lat=18\.47/);
  });

  it("omits undefined radius while keeping other filters", () => {
    const s = qs({
      specialty: "cardiology",
      radiusKm: undefined,
    });
    assert.match(s, /specialty=cardiology/);
    assert.doesNotMatch(s, /radiusKm/);
  });
});
