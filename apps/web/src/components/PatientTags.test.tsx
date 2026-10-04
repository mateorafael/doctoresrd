/** Patient header tags: doctor editor (chips with ×, category, save diff) and the change history. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../i18n/context";
import type { PatientTagChange } from "../utils/emr";
import { PatientTagEditor, diffTags, draftFrom } from "./PatientTagEditor";
import { PatientTagHistory } from "./PatientTagHistory";
import { MedicalBioCard } from "./MedicalBioCard";

const wrap = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(I18nProvider, null, el));
const patient = { allergies: ["Penicilina"], continuousMedications: ["Metformina 500 mg"], medicalConditions: [] as string[] };

describe("PatientTagEditor (doctor)", () => {
  it("text field + category select + Agregar; chips with an × per tag; Guardar etiquetas", () => {
    const html = wrap(createElement(PatientTagEditor, { token: "t", patientId: "pat-1", patient, onSaved: () => {}, onClose: () => {} }));
    assert.ok(html.includes("Editar etiquetas del paciente"));
    assert.ok(html.includes("Nueva etiqueta"));
    assert.match(html, /<select[^>]*>.*Alergia.*Medicamento continuo.*Condición.*<\/select>/s);
    assert.ok(html.includes(">Agregar<"));
    assert.ok(html.includes('aria-label="Quitar Penicilina"'));
    assert.ok(html.includes('aria-label="Quitar Metformina 500 mg"'));
    assert.ok(html.includes("Sin etiquetas."), "empty condition group");
    assert.ok(html.includes(">Guardar etiquetas<"));
  });

  it("saves only the differences: removals first, then additions", () => {
    const before = draftFrom(patient);
    const after = { allergy: ["Sulfas"], medication: ["Metformina 500 mg"], condition: ["Asma"] };
    assert.deepEqual(diffTags(before, after), [
      { action: "remove", category: "allergy", tag: "Penicilina" },
      { action: "add", category: "allergy", tag: "Sulfas" },
      { action: "add", category: "condition", tag: "Asma" },
    ]);
    assert.deepEqual(diffTags(before, draftFrom(patient)), []);
  });
});

describe("PatientTagHistory", () => {
  const changes: PatientTagChange[] = [
    { id: "c2", patientId: "pat-1", category: "allergy", tag: "Sulfas", action: "remove", doctorId: "doc-1", doctorName: "Dra. María Fernández", createdAt: "2026-10-04T14:00:00.000Z" },
    { id: "c1", patientId: "pat-1", category: "allergy", tag: "Sulfas", action: "add", doctorId: "doc-2", doctorName: "Dr. Luis Gómez", createdAt: "2026-10-03T14:00:00.000Z" },
  ];
  it("who added / removed what, when", () => {
    const html = wrap(createElement(PatientTagHistory, { changes }));
    assert.ok(html.includes("Historial de etiquetas"));
    assert.ok(html.includes("Dra. María Fernández quitó alergia «Sulfas»"));
    assert.ok(html.includes("Dr. Luis Gómez agregó alergia «Sulfas»"));
    assert.ok(html.indexOf("quitó") < html.indexOf("agregó"), "newest first, as sent by the API");
    assert.equal((html.match(/<time/g) ?? []).length, 2);
  });
  it("empty state", () => {
    assert.ok(wrap(createElement(PatientTagHistory, { changes: [] })).includes("Sin cambios registrados."));
  });
});

describe("MedicalBioCard", () => {
  it("no longer edits allergies / medications / conditions (blood type only)", () => {
    const html = wrap(
      createElement(MedicalBioCard, {
        bio: { bloodType: "O+", ...patient, bioUpdatedAt: null, bioUpdatedByName: null },
        edit: { token: "t", patientId: "pat-1", onSaved: () => {} },
      })
    );
    assert.ok(html.includes("Editar tipo de sangre"));
    assert.ok(!html.includes("Separa con comas"));
  });
});
