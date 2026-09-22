import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SPECIALTY_CATALOG,
  countSubspecialties,
  findSpecialty,
  findSubspecialty,
} from "@doctoresrd/shared";

describe("specialty catalog", () => {
  it("has a comprehensive set of Spanish-named specialties and subspecialties", () => {
    assert.ok(SPECIALTY_CATALOG.length >= 30, "expected many specialties");
    assert.ok(countSubspecialties() >= 150, `expected many subspecialties, got ${countSubspecialties()}`);
    for (const s of SPECIALTY_CATALOG) {
      assert.ok(s.nameEs && s.nameEs.trim().length > 0, `missing nameEs for ${s.id}`);
      for (const sub of s.subspecialties) {
        assert.equal(sub.specialtyId, s.id);
        assert.ok(sub.nameEs && sub.nameEs.trim().length > 0, `missing nameEs for ${sub.id}`);
      }
    }
  });

  it("resolves known specialty/subspecialty pairs", () => {
    const cardio = findSpecialty("spec-cardiology");
    assert.ok(cardio);
    assert.equal(cardio!.nameEs, "Cardiología");
    const hemo = findSubspecialty("sub-hemodynamics", "spec-cardiology");
    assert.ok(hemo);
    assert.equal(hemo!.nameEs, "Hemodinámica");
    const ep = findSubspecialty("sub-electrophysiology");
    assert.ok(ep);
    assert.equal(ep!.nameEs, "Electrofisiología");
    const hf = findSubspecialty("sub-heart-failure");
    assert.ok(hf);
    assert.equal(hf!.nameEs, "Insuficiencia cardíaca");

    const peds = findSpecialty("spec-pediatrics");
    assert.ok(peds);
    assert.ok(findSubspecialty("sub-neonatology", "spec-pediatrics"));
    assert.ok(findSubspecialty("sub-pediatric-cardio", "spec-pediatrics"));

    const dent = findSpecialty("spec-dentistry");
    assert.ok(dent);
    assert.equal(dent!.nameEs, "Odontología");
    for (const id of [
      "sub-endodontics",
      "sub-orthodontics",
      "sub-periodontics",
      "sub-prosthodontics",
      "sub-oral-surgery",
      "sub-pediatric-dentistry",
      "sub-implants",
    ]) {
      const sub = findSubspecialty(id, "spec-dentistry");
      assert.ok(sub, `missing ${id}`);
      assert.ok(sub!.nameEs.includes(" ") || sub!.nameEs.length > 3);
    }
  });

  it("serves Spanish names via the fake/API specialty list shape", () => {
    // Mirrors apps/api/src/data/fake.ts: export const specialties = SPECIALTY_CATALOG
    const payload = SPECIALTY_CATALOG;
    const dentistry = payload.find((s) => s.id === "spec-dentistry");
    assert.ok(dentistry);
    assert.equal(dentistry!.nameEs, "Odontología");
    assert.ok(dentistry!.subspecialties.some((s) => s.nameEs === "Endodoncia"));
    assert.ok(dentistry!.subspecialties.some((s) => s.nameEs === "Ortodoncia"));
  });
});
