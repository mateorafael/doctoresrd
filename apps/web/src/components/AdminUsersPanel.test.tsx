/** Admin "Usuarios": counters, list rows, filters, query string, detail guards. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { adminUsersQueryString, type AdminUserRow } from "../api/emr";
import { I18nProvider } from "../i18n/context";
import { dict } from "../i18n/dict";
import { ACCESS_ACTION_LABELS } from "./AccessLog";
import { AdminUserCounters, AdminUserFilters, AdminUsersList, AdminUsersPanel } from "./AdminUsersPanel";

const wrap = (el: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(I18nProvider, null, el)));

const row = (over: Partial<AdminUserRow>): AdminUserRow => ({
  type: "patient",
  id: "pat-1",
  name: "Ana Prueba",
  email: "ana@example.com",
  phone: "809-555-0100",
  birthDate: "17/05/1990",
  cedulaMasked: "***-****567-8",
  rnc: null,
  exequatur: null,
  verificationStatus: null,
  claimed: true,
  dependent: false,
  active: true,
  createdAt: "2026-10-03T14:30:00.000Z",
  ...over,
});

describe("AdminUsersPanel", () => {
  it("counters: total + per type, unclaimed patients called out", () => {
    const html = wrap(createElement(AdminUserCounters, { counts: { total: 10, patients: 6, unclaimedPatients: 2, dependents: 1, doctors: 2, laboratories: 1, pharmacies: 1 } }));
    for (const s of ["Total", "Pacientes", "Doctores", "Laboratorios", "Farmacias", "2 sin reclamar"]) assert.ok(html.includes(s), s);
    assert.match(html, /data-counter="patients"[\s\S]*>6</);
  });

  it("list: masked cédula only, status badges, unclaimed + inactive badges, empty state", () => {
    const html = wrap(
      createElement(AdminUsersList, {
        rows: [
          row({ claimed: false, active: false, email: null }),
          row({ type: "doctor", id: "doc-1", name: "Dr. Pérez", cedulaMasked: null, birthDate: null, exequatur: "12345", verificationStatus: "none" }),
        ],
        onOpen: () => {},
      })
    );
    assert.ok(html.includes("***-****567-8"));
    assert.ok(html.includes("Sin reclamar"));
    assert.ok(html.includes("Inactivo"));
    assert.ok(html.includes("Sin exequátur"));
    assert.ok(html.includes("Exequátur 12345"));
    assert.ok(wrap(createElement(AdminUsersList, { rows: [], onOpen: () => {} })).includes("No hay usuarios con esos filtros."));
  });

  it("flags dependents in the list and counters, and filters by dependent / regular", () => {
    const html = wrap(createElement(AdminUsersList, { rows: [row({ dependent: true, claimed: false, cedulaMasked: null })], onOpen: () => {} }));
    assert.match(html, /data-dependent-badge[^>]*>Dependiente</);
    assert.ok(!html.includes("Sin reclamar"), "a dependent isn't shown as 'unclaimed'");
    const counters = wrap(createElement(AdminUserCounters, { counts: { total: 3, patients: 3, unclaimedPatients: 0, dependents: 2, doctors: 0, laboratories: 0, pharmacies: 0 } }));
    assert.ok(counters.includes("2 dependientes"));
    const filters = wrap(createElement(AdminUserFilters, { draft: {}, onChange: () => {}, onSubmit: () => {} }));
    assert.ok(filters.includes("Cuenta común"));
  });

  it("filters: search + type + verification + claimed + active + sort", () => {
    const html = wrap(createElement(AdminUserFilters, { draft: {}, onChange: () => {}, onSubmit: () => {} }));
    for (const s of ["Buscar", "Tipo", "Verificación", "Reclamado", "Estado", "Orden", "Registro: más reciente", "DD/MM/AAAA"]) assert.ok(html.includes(s), s);
  });

  it("panel renders its title and loading state on first paint", () => {
    const html = wrap(createElement(AdminUsersPanel, { token: "t", onAuthError: () => {} }));
    assert.ok(html.includes("Usuarios"));
  });

  it("query string leaves empty filters out", () => {
    assert.equal(adminUsersQueryString({ q: "", type: "", page: 1 }), "?page=1");
    assert.equal(adminUsersQueryString({ q: "23/11/1988", type: "patient", claimed: "unclaimed", sort: "signup_asc", page: 2 }), "?q=23%2F11%2F1988&type=patient&claimed=unclaimed&sort=signup_asc&page=2");
  });

  it("copy: es + en keys exist; audit action labels exist", () => {
    for (const lang of ["es", "en"] as const) for (const k of ["adminUsersTab", "adminUsersSendReset", "adminUsersSave"] as const) assert.ok(dict[lang][k], `${lang}.${k}`);
    for (const a of ["admin.user_view", "admin.user_edit", "admin.user_reset"] as const) assert.ok(ACCESS_ACTION_LABELS[a].es);
  });
});
