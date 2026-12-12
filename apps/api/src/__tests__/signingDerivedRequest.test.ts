/** Signing reuses the professional's route handlers with a derived request; it must work on Workers, where Express getters touch private fields. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Request } from "express";
import { deriveRequest } from "../auxiliares/signing/derivedRequest";

/** Mimics workerd's node:http IncomingMessage: socket and ip rely on a private field. */
class WorkersLikeRequest {
  #socket = { remoteAddress: "203.0.113.7" };
  headers: Record<string, string> = { "user-agent": "unit-test" };
  auth: unknown = { sub: "caller", role: "pharmacy" };
  body: unknown = { original: true };
  get socket() { return this.#socket; }
  get ip() { return this.socket.remoteAddress; }
  get(name: string) { return this.headers[name.toLowerCase()]; }
}

describe("deriveRequest", () => {
  it("Object.create(req) breaks private-field getters (the Workers failure this replaces)", () => {
    const broken = Object.create(new WorkersLikeRequest()) as WorkersLikeRequest;
    assert.throws(() => broken.ip, TypeError);
  });

  it("reads getters and methods with the real request as this, and applies the overrides", () => {
    const real = new WorkersLikeRequest();
    const derived = deriveRequest(real as unknown as Request, { auth: { sub: "doc-1", role: "doctor" }, params: { id: "pat-1" }, body: { type: "prescription" } }) as unknown as WorkersLikeRequest & { params: unknown };
    assert.equal(derived.ip, "203.0.113.7");
    assert.equal(derived.get("User-Agent"), "unit-test");
    assert.deepEqual(derived.auth, { sub: "doc-1", role: "doctor" });
    assert.deepEqual(derived.params, { id: "pat-1" });
    assert.deepEqual(derived.body, { type: "prescription" });
    assert.ok("params" in derived);
  });

  it("never writes through to the caller's request", () => {
    const real = new WorkersLikeRequest();
    const derived = deriveRequest(real as unknown as Request, { body: { x: 1 } }) as unknown as { body: unknown; extra?: string };
    derived.body = { x: 2 };
    derived.extra = "set by a handler";
    assert.deepEqual(derived.body, { x: 2 });
    assert.equal(derived.extra, "set by a handler");
    assert.deepEqual(real.body, { original: true });
    assert.equal((real as unknown as { extra?: string }).extra, undefined);
  });
});
