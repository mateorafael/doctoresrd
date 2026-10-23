/** Access-log viewers: table rendering, labels for every action, DR time. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../i18n/context";
import type { AccessLogPage, AccessLogView } from "../utils/emr";
import { ACCESS_ACTION_LABELS, AccessLogTable, AdminAuditPanel, RecordAccessLogSection, actionLabel } from "./AccessLog";

const wrap = (el: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(I18nProvider, null, el)));

const row: AccessLogView = {
  id: "acc-1",
  actorType: "laboratory",
  actorId: "fac-9",
  actorName: "Laboratorio Prueba",
  actorInstitution: "Laboratorio Prueba",
  action: "record.add",
  entity: "record:r1",
  createdAt: "2026-10-03T14:30:00.000Z",
  patientId: "pat-1",
  patientName: "Ana Prueba",
  patientCedula: "00100000001",
};

describe("AccessLogTable", () => {
  it("patient view: who, type, action, DR time; no patient column", () => {
    const html = wrap(createElement(AccessLogTable, { items: [row], showPatient: false }));
    assert.ok(html.includes("Laboratorio Prueba"));
    assert.ok(html.includes("Agregó al historial"));
    assert.match(html, /10:30/);
    assert.ok(html.includes("hora RD"));
    assert.ok(!html.includes("00100000001"));
    assert.ok(!html.includes("fac-9"), "no internal ids for patients");
  });

  it("admin view shows the patient and actor id", () => {
    const html = wrap(createElement(AccessLogTable, { items: [row], showPatient: true }));
    assert.ok(html.includes("Ana Prueba"));
    assert.ok(html.includes("00100000001"));
    assert.ok(html.includes("fac-9"));
  });

  it("every action has es/en labels", () => {
    for (const [k, v] of Object.entries(ACCESS_ACTION_LABELS)) {
      assert.ok(v.es && v.en, k);
    }
    assert.equal(actionLabel("admin.audit_view", "es"), "Consultó el registro de accesos");
  });

  it("admin panel renders filters (cédula, actor, action, dates)", () => {
    const html = wrap(createElement(AdminAuditPanel, { token: "t", onAuthError: () => {} }));
    for (const s of ["Cédula", "Tipo de actor", "ID del actor", "Acción", "Desde", "Hasta"]) assert.ok(html.includes(s), s);
    assert.match(html, /type="date"/);
  });
});

describe("RecordAccessLogSection (doctor / admin read-only)", () => {
  it("renders the titled read-only section (no form, no buttons besides the pager)", () => {
    const html = wrap(createElement(RecordAccessLogSection, { load: () => new Promise<AccessLogPage>(() => {}) }));
    assert.ok(html.includes("Accesos al expediente"));
    assert.ok(html.includes('aria-expanded="false"'), "closed by default");
    assert.ok(html.includes('data-testid="record-access-log"'));
    assert.ok(!html.includes("<form"));
  });
});

describe("AccessFolder (collapsible 'Accesos al expediente')", () => {
  it("is closed by default: compact header with title + count, aria-expanded=false, list hidden", async () => {
    const { AccessFolder } = await import("./AccessLog");
    const html = wrap(createElement(AccessFolder, { id: "x", title: "Accesos al expediente", count: 12, children: createElement("p", null, "LISTA") }));
    assert.match(html, /aria-expanded="false"/);
    assert.match(html, /Accesos al expediente/);
    assert.match(html, /\(12\)/);
    assert.doesNotMatch(html, /LISTA/);
    const open = wrap(createElement(AccessFolder, { id: "x", title: "T", count: 1, defaultOpen: true, children: createElement("p", null, "LISTA") }));
    assert.match(open, /aria-expanded="true"/);
    assert.match(open, /LISTA/);
  });
});
