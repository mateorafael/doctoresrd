/** Dependientes UI: list, migrate button only for 18+, form rules, DR-calendar age boundary, banner. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../i18n/context";
import { dict } from "../i18n/dict";
import { DependentBanner } from "../pages/PatientSearchPage";
import { ACCESS_ACTION_LABELS } from "./AccessLog";
import { CreateDependentForm, DependentsList, MigrateDependentForm, validateDependentForm } from "./DependentsPanel";
import { isDependentAge, isMigratableAge, type DependentSummary, type PatientLookupResult } from "../utils/emr";

const wrap = (el: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(I18nProvider, null, el)));

const dep = (over: Partial<DependentSummary>): DependentSummary => ({
  id: "pat-d1",
  name: "Niña Pérez",
  photoUrl: null,
  birthDate: "2016-04-02",
  age: 10,
  cedula: "",
  canMigrate: false,
  ...over,
});

describe("DependentsList", () => {
  it("shows name, badge, age, 'Sin cédula'; the migrate button ONLY when 18+", () => {
    const html = wrap(
      createElement(DependentsList, {
        items: [dep({}), dep({ id: "pat-d2", name: "Joven Dieciocho", age: 18, canMigrate: true, cedula: "001-1234567-8" })],
        onOpen: () => {},
        onMigrate: () => {},
      })
    );
    assert.ok(html.includes("Niña Pérez") && html.includes("Dependiente") && html.includes("10 años") && html.includes("Sin cédula"));
    assert.ok(html.includes("001-1234567-8"));
    assert.equal(html.split("Migrar a cuenta común").length - 1, 1, "exactly one migrate button (the 18-year-old)");
    const under = wrap(createElement(DependentsList, { items: [dep({})], onOpen: () => {}, onMigrate: () => {} }));
    assert.ok(!under.includes("Migrar a cuenta común"));
    const noHandler = wrap(createElement(DependentsList, { items: [dep({ canMigrate: true })], onOpen: () => {} }));
    assert.ok(!noHandler.includes("Migrar a cuenta común"), "viewers who can't migrate never see the button");
  });
  it("empty state", () => {
    assert.ok(wrap(createElement(DependentsList, { items: [], onOpen: () => {} })).includes("Todavía no tienes dependientes."));
  });
});

describe("forms", () => {
  it("create form: name, birth date, OPTIONAL cédula, optional photo", () => {
    const html = wrap(createElement(CreateDependentForm, { create: async () => dep({}), onCreated: () => {}, onCancel: () => {} }));
    for (const s of ["Nombre completo", "Fecha de nacimiento", "Cédula (opcional)", "Foto (opcional)", "Guardar dependiente"]) assert.ok(html.includes(s), s);
  });
  it("migrate form asks for cédula and email", () => {
    const html = wrap(createElement(MigrateDependentForm, { name: "Joven", migrate: async () => { throw new Error("x"); }, onDone: () => {}, onCancel: () => {} }));
    for (const s of ["Cédula", "Correo de la persona", "Migrar y generar código"]) assert.ok(html.includes(s), s);
  });
  it("validateDependentForm mirrors the API: age < 18, optional cédula with check digit", () => {
    const now = new Date("2026-10-16T12:00:00Z");
    assert.equal(validateDependentForm({ name: "Ana Pérez", birthDate: "2016-01-01", cedula: "" }, now), null);
    assert.equal(validateDependentForm({ name: "An", birthDate: "2016-01-01", cedula: "" }, now), "createPatientNameInvalid");
    assert.equal(validateDependentForm({ name: "Ana Pérez", birthDate: "", cedula: "" }, now), "createPatientBirthRequired");
    assert.equal(validateDependentForm({ name: "Ana Pérez", birthDate: "2008-10-16", cedula: "" }, now), "dependentsMinorOnly", "turned 18 today");
    assert.equal(validateDependentForm({ name: "Ana Pérez", birthDate: "2008-10-17", cedula: "" }, now), null, "turns 18 tomorrow");
    assert.equal(validateDependentForm({ name: "Ana Pérez", birthDate: "2016-01-01", cedula: "123" }, now), "cedulaInvalid");
    assert.equal(validateDependentForm({ name: "Ana Pérez", birthDate: "2016-01-01", cedula: "00112345679" }, now), "createPatientCheckDigit");
  });
});

describe("18th birthday on the Dominican calendar (any browser time zone)", () => {
  it("minor until 03:59:59Z, adult from 04:00:00Z on the birthday (00:00 DR)", () => {
    const b = "2008-10-16";
    assert.equal(isDependentAge(b, new Date("2026-10-16T03:59:59Z")), true);
    assert.equal(isMigratableAge(b, new Date("2026-10-16T03:59:59Z")), false);
    assert.equal(isDependentAge(b, new Date("2026-10-16T04:00:00Z")), false);
    assert.equal(isMigratableAge(b, new Date("2026-10-16T04:00:00Z")), true);
  });
});

describe("DependentBanner (doctor)", () => {
  const patient = (canMigrate: boolean): PatientLookupResult => ({
    id: "pat-d1",
    name: "Joven Doctor",
    cedula: "",
    photoUrl: null,
    birthDate: "2008-10-16",
    age: 18,
    bloodType: null,
    medicalConditions: [],
    allergies: [], insurances: [],
    continuousMedications: [],
    bioUpdatedAt: null,
    bioUpdatedByName: null,
    claimed: false,
    dependent: { guardianKind: "patient", guardianName: "Madre Tutora", canMigrate },
  });
  it("names the guardian; migrate button only when the API says canMigrate", () => {
    const yes = wrap(createElement(DependentBanner, { token: "t", patient: patient(true), onMigrated: () => {} }));
    assert.ok(yes.includes("Dependiente de Madre Tutora"));
    assert.ok(yes.includes("Migrar a cuenta común"));
    const no = wrap(createElement(DependentBanner, { token: "t", patient: patient(false), onMigrated: () => {} }));
    assert.ok(!no.includes("Migrar a cuenta común"));
  });
});

describe("copy", () => {
  it("es + en strings and audit labels exist", () => {
    for (const lang of ["es", "en"] as const) for (const k of ["dependentsTitle", "dependentsMigrate", "dependentsMigrateHelp", "dependentsAdd"] as const) assert.ok(dict[lang][k], `${lang}.${k}`);
    assert.ok(ACCESS_ACTION_LABELS["dependent.migrate"].es);
    assert.ok(ACCESS_ACTION_LABELS["dependent.update"].es);
  });
});
