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

/** Fold accents/case so "Cirugía" matches "cirugia". */
const fold = (x: string) =>
  x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

describe("specialty catalog audit (completeness + integrity)", () => {
  const topNames = () => SPECIALTY_CATALOG.map((s) => fold(s.nameEs));
  const allSubNames = (specId?: string) =>
    SPECIALTY_CATALOG.filter((s) => !specId || s.id === specId).flatMap((s) => s.subspecialties.map((x) => fold(x.nameEs)));

  it("every id is unique and every subspecialty points at its parent; names are unique within a specialty", () => {
    const specIds = SPECIALTY_CATALOG.map((s) => s.id);
    assert.equal(new Set(specIds).size, specIds.length);
    const subIds = SPECIALTY_CATALOG.flatMap((s) => s.subspecialties.map((x) => x.id));
    assert.equal(new Set(subIds).size, subIds.length, "subspecialty ids are globally unique");
    assert.equal(new Set(SPECIALTY_CATALOG.map((s) => fold(s.nameEs))).size, SPECIALTY_CATALOG.length, "no duplicate specialty names");
    for (const s of SPECIALTY_CATALOG) {
      assert.match(s.id, /^spec-[a-z0-9-]+$/);
      assert.ok(s.name.trim() && s.nameEs.trim());
      const names = s.subspecialties.map((x) => fold(x.nameEs));
      assert.equal(new Set(names).size, names.length, `duplicate subspecialty in ${s.id}`);
      for (const x of s.subspecialties) {
        assert.match(x.id, /^sub-[a-z0-9-]+$/);
        assert.equal(x.specialtyId, s.id);
        assert.ok(x.name.trim() && x.nameEs.trim(), x.id);
      }
    }
  });

  it("Cirugía general includes endovascular and vascular surgery (and the other core sub-branches)", () => {
    const names = allSubNames("spec-surgery");
    for (const n of ["Cirugía endovascular", "Cirugía vascular", "Cirugía bariátrica y metabólica", "Cirugía de la pared abdominal y hernias", "Cirugía oncológica", "Cirugía de cabeza y cuello", "Cirugía torácica", "Cirugía colorrectal", "Cirugía hepatobiliar"]) {
      assert.ok(names.includes(fold(n)), `Cirugía general is missing ${n}`);
    }
    assert.ok(allSubNames("spec-cardiac-surgery").includes(fold("Cirugía endovascular")));
  });

  it("covers a complete reference list of medical and dental specialties (top-level or sub)", () => {
    const reference = [
      "Medicina general", "Medicina familiar", "Medicina interna", "Pediatría", "Neonatología", "Cardiología", "Dermatología", "Ginecología y obstetricia",
      "Neurología", "Psiquiatría", "Psicología clínica", "Oftalmología", "Otorrinolaringología", "Traumatología y ortopedia", "Urología", "Nefrología",
      "Endocrinología", "Gastroenterología", "Hepatología", "Neumología", "Reumatología", "Oncología", "Hematología", "Alergología", "Inmunología clínica",
      "Infectología", "Geriatría", "Medicina física y rehabilitación", "Medicina del deporte", "Medicina de emergencia", "Anestesiología", "Cirugía general",
      "Cirugía plástica", "Neurocirugía", "Cirugía cardiovascular", "Cirugía pediátrica", "Cirugía torácica", "Cirugía oncológica", "Cirugía bariátrica y metabólica",
      "Angiología y cirugía vascular", "Coloproctología", "Mastología", "Radiología", "Medicina nuclear", "Radioterapia (oncología radioterápica)", "Anatomía patológica",
      "Medicina crítica", "Nutrición", "Odontología", "Ortodoncia", "Endodoncia", "Periodoncia", "Odontopediatría", "Implantología", "Prostodoncia",
      "Cirugía oral y maxilofacial", "Genética médica", "Medicina del dolor", "Cuidados paliativos", "Medicina legal y forense", "Salud pública y epidemiología",
      "Medicina estética", "Medicina del trabajo", "Neurofisiología clínica", "Audiología y foniatría", "Medicina reproductiva y fertilidad", "Medicina del sueño",
      "Cirugía de columna", "Cirugía endovascular", "Flebología y linfología", "Medicina transfusional y banco de sangre", "Medicina hiperbárica",
      "Cardiología intervencionista", "Electrofisiología", "Hemodinámica", "Neonatología", "Medicina materno-fetal", "Oncología ginecológica", "Neuroradiología",
      "Radiología intervencionista", "Cirugía de la mano", "Cirugía craneofacial", "Cirugía de quemados", "Retina y vítreo", "Glaucoma", "Estrabismo", "Neuro-oftalmología",
      "Neuropsicología", "Psiquiatría infantil y del adolescente", "Medicina del viajero", "Toxicología médica", "Cuidados intensivos pediátricos",
    ];
    const have = new Set([...topNames(), ...allSubNames()]);
    const missing = reference.filter((n) => !have.has(fold(n)));
    assert.deepEqual(missing, [], `missing from the catalog: ${missing.join(", ")}`);
  });

  it("is much larger than before the audit", () => {
    assert.ok(SPECIALTY_CATALOG.length >= 60, `got ${SPECIALTY_CATALOG.length}`);
    assert.ok(countSubspecialties() >= 650, `got ${countSubspecialties()}`);
  });

  it("every specialty has at least a handful of subspecialties (nobody is left out)", () => {
    for (const s of SPECIALTY_CATALOG) assert.ok(s.subspecialties.length >= 5, `${s.id} has ${s.subspecialties.length}`);
  });
});

