/** The audited catalog is what the API serves and what a doctor can pick in their profile. */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { SPECIALTY_CATALOG } from "@doctoresrd/shared";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { getDoctor } from "../data/fake";
import { resetAllRateLimitsForTests } from "../services/rateLimit";

let server: Server;
let base = "";
before(async () => {
  server = await new Promise((resolve) => {
    const s = createApp().listen(0, "127.0.0.1", () => resolve(s));
  });
  const a = server.address();
  if (!a || typeof a === "string") throw new Error("no address");
  base = `http://127.0.0.1:${a.port}`;
});
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("specialties API after the audit", () => {
  it("GET /specialties serves every specialty and subspecialty, incl. Cirugía endovascular", async () => {
    const list = (await (await fetch(`${base}/specialties`)).json()) as typeof SPECIALTY_CATALOG;
    assert.equal(list.length, SPECIALTY_CATALOG.length);
    const surgery = list.find((s) => s.id === "spec-surgery")!;
    assert.ok(surgery.subspecialties.some((x) => x.nameEs === "Cirugía endovascular"));
    assert.ok(surgery.subspecialties.some((x) => x.nameEs === "Cirugía vascular"));
    assert.ok(list.some((s) => s.id === "spec-vascular" && s.nameEs === "Angiología y cirugía vascular"));
  });

  it("a doctor can choose the new specialty / subspecialty in their profile", async () => {
    resetAllRateLimitsForTests();
    const token = signToken({ sub: "doc-1", role: "doctor", email: "doc-1@example.com" });
    const sub = SPECIALTY_CATALOG.find((s) => s.id === "spec-surgery")!.subspecialties.find((x) => x.nameEs === "Cirugía endovascular")!;
    const save = (json: object) =>
      fetch(`${base}/doctors/me/profile`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(json) });
    const ok = await save({ specialtyId: "spec-surgery", subspecialtyId: sub.id });
    assert.equal(ok.status, 200, await ok.clone().text());
    assert.equal(getDoctor("doc-1")!.subspecialtyId, sub.id);
    const vascular = await save({ specialtyId: "spec-vascular", subspecialtyId: SPECIALTY_CATALOG.find((s) => s.id === "spec-vascular")!.subspecialties[0]!.id });
    assert.equal(vascular.status, 200);
  });
});
