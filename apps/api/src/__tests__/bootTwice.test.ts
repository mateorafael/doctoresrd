import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createApp } from "../app";

// Workers: a new Durable Object instance in a warm isolate must not crash the API with a module-level
// "duplicate" error, even if the app were built twice in the same module graph.
process.env.INSTITUCIONES_ENABLED = "1";
process.env.AUXILIARES_ENABLED = "1";
process.env.BILLING_ENABLED = "1";

describe("boot twice in one isolate", () => {
  it("createApp() can run twice without throwing (limiters, permissions, routers)", () => {
    assert.doesNotThrow(() => {
      createApp();
      createApp();
    });
  });
});
