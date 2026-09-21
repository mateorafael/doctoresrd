import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { withRetry } from "../services/retry";

describe("withRetry", () => {
  it("retries once then succeeds", async () => {
    let calls = 0;
    const value = await withRetry(
      () => {
        calls += 1;
        if (calls === 1) throw new Error("transient");
        return "ok";
      },
      { retries: 1 }
    );
    assert.equal(value, "ok");
    assert.equal(calls, 2);
  });

  it("throws after exhausting retries", async () => {
    let calls = 0;
    await assert.rejects(
      () =>
        withRetry(
          () => {
            calls += 1;
            throw new Error("always");
          },
          { retries: 1 }
        ),
      /always/
    );
    assert.equal(calls, 2);
  });
});
