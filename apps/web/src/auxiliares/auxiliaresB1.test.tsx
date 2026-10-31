import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { auxiliaresEnabled } from "./flag";
import { formatDr } from "./api";

describe("Auxiliares B1 (web)", () => {
  it("flag is off by default", () => {
    assert.equal(auxiliaresEnabled(), false);
  });
  it("times are shown in Dominican Republic time regardless of the browser zone", () => {
    // 03:30 UTC = 23:30 previous day in Santo Domingo (UTC-4)
    const s = formatDr("2026-10-31T03:30:00.000Z");
    assert.match(s, /30\/10\/26/);
    assert.match(s, /11:30/);
  });
});
