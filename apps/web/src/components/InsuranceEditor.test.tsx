import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../i18n/context";
import { INSURERS, type InsurancePolicy } from "../utils/insurance";
import { InsuranceFields, PatientInsurance, blankInsuranceDraft, draftsFromPolicies, draftsToPolicies } from "./InsuranceEditor";

const wrap = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(I18nProvider, null, el));
const P1: InsurancePolicy = { insurerId: "senasa", insurerName: "SeNaSa", plan: "Contributivo", policyNumber: "SN-12345678", expiresOn: "2030-12-31", notes: null };
const P2: InsurancePolicy = { insurerId: "other", insurerName: "Seguro Nuevo", plan: null, policyNumber: "ABC 9981", expiresOn: "2001-01-01", notes: "Titular" };

describe("PatientInsurance (header block)", () => {
  it("lists principal and secundario, flags an expired one, read-only without save", () => {
    const html = wrap(createElement(PatientInsurance, { insurances: [P1, P2] }));
    assert.ok(html.includes("Seguro médico"));
    assert.ok(html.includes("SeNaSa") && html.includes("Contributivo") && html.includes("SN-12345678"));
    assert.ok(html.includes("Seguro Nuevo") && html.includes("Titular"));
    assert.ok(html.includes("Principal") && html.includes("Secundario"));
    assert.ok(html.includes("Vencido"), "expired policy is flagged");
    assert.ok(html.includes("31/12/2030"));
    assert.ok(!html.includes("insurance-edit"), "no edit button for pharmacies / labs");
  });
  it("empty state; edit button only when the viewer can save", () => {
    const ro = wrap(createElement(PatientInsurance, { insurances: [] }));
    assert.ok(ro.includes("Sin seguro médico registrado."));
    assert.ok(!ro.includes("insurance-edit"));
    const rw = wrap(createElement(PatientInsurance, { insurances: [], save: async () => {} }));
    assert.ok(rw.includes('data-testid="insurance-edit"') && rw.includes("Agregar seguro médico"));
    assert.ok(wrap(createElement(PatientInsurance, { insurances: undefined })).includes("Sin seguro"));
  });
});

describe("InsuranceFields + drafts", () => {
  it("renders the insurer dropdown with the catalog plus 'Otra', and the add button up to two", () => {
    const html = wrap(createElement(InsuranceFields, { value: [blankInsuranceDraft()], onChange: () => {} }));
    for (const i of INSURERS) assert.ok(html.includes(i.name.replace("&", "&amp;")), i.name);
    assert.ok(html.includes(">Otra<"));
    assert.ok(html.includes("Seguro principal"));
    assert.ok(html.includes("Agregar seguro secundario"));
    const two = wrap(createElement(InsuranceFields, { value: [blankInsuranceDraft(), blankInsuranceDraft()], onChange: () => {} }));
    assert.ok(two.includes("Seguro secundario") && !two.includes('data-testid="insurance-add"'));
  });
  it("'Otra' shows the free-text name; known insurers don't", () => {
    const other = wrap(createElement(InsuranceFields, { value: draftsFromPolicies([P2]), onChange: () => {} }));
    assert.ok(other.includes("insurance-other-0"));
    const known = wrap(createElement(InsuranceFields, { value: draftsFromPolicies([P1]), onChange: () => {} }));
    assert.ok(!known.includes("insurance-other-0"));
  });
  it("draftsToPolicies validates with the shared rules and round-trips", () => {
    assert.deepEqual(draftsToPolicies(draftsFromPolicies([P1, P2])), { ok: true, value: [P1, P2] });
    const bad = draftsToPolicies([blankInsuranceDraft()]);
    assert.ok(!bad.ok && bad.error.includes("aseguradora"));
    const short = draftsToPolicies([{ ...draftsFromPolicies([P1])[0]!, policyNumber: "1" }]);
    assert.ok(!short.ok);
    assert.deepEqual(draftsToPolicies([]), { ok: true, value: [] });
  });
});

describe("shared mirror + privacy", () => {
  it("has no local copy: re-exports packages/shared/src/insurance.ts", () => {
    const web = readFileSync(new URL("../utils/insurance.ts", import.meta.url), "utf8");
    assert.match(web, /export \* from "\.\.\/\.\.\/\.\.\/\.\.\/packages\/shared\/src\/insurance";/);
    assert.ok(!/export (function|const|type|interface) /.test(web), "no duplicated definitions in the web copy");
  });
});
