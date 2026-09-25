import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calendarErrorKey } from "./calendarReason";
import { dict } from "../i18n/dict";

describe("calendarErrorKey", () => {
  it("maps known OAuth callback reasons", () => {
    assert.equal(calendarErrorKey("access_denied"), "calendarErrAccessDenied");
    assert.equal(calendarErrorKey("invalid_state"), "calendarErrInvalidState");
    assert.equal(calendarErrorKey("missing_params"), "calendarErrInvalidState");
    assert.equal(calendarErrorKey("scope_denied"), "calendarErrScopeDenied");
    assert.equal(calendarErrorKey("no_refresh_token"), "calendarErrNoRefreshToken");
    assert.equal(calendarErrorKey("exchange_failed"), "calendarErrExchange");
    assert.equal(calendarErrorKey("not_configured"), "calendarNotConfigured");
  });

  it("falls back to a generic calendar error", () => {
    assert.equal(calendarErrorKey(null), "calendarErrGeneric");
    assert.equal(calendarErrorKey("weird"), "calendarErrGeneric");
  });

  it("every key has Spanish and English text", () => {
    for (const r of ["access_denied", "invalid_state", "scope_denied", "no_refresh_token", "exchange_failed", "not_configured", "x"]) {
      const k = calendarErrorKey(r);
      assert.ok(dict.es[k]);
      assert.ok(dict.en[k]);
    }
  });
});
