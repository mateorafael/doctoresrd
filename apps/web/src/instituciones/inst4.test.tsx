import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { hasPerm, type InstMe } from "./api";
import { InstLegalList, InstUsersView } from "./InstUsers";
import { InstActivatePage } from "./InstActivatePage";

const me = (role: string, permissions: string[] = []): InstMe => ({ user: { id: "u1", name: "Ana", role, permissions }, institution: { id: "i1", kind: "clinica", name: "Clínica", status: "aprobada", city: "Santiago" } });
const users = [
  { id: "u1", name: "Ana", email: "a@x.do", role: "owner", permissions: [], status: "activo", lastLoginAt: null, confidentialityAccepted: false },
  { id: "u2", name: "Luis", email: "l@x.do", role: "staff", permissions: ["inst.agenda.view"], status: "activo", lastLoginAt: null, confidentialityAccepted: true },
  { id: "u3", name: "Eva", email: "e@x.do", role: "admin", permissions: ["inst.agenda.view"], status: "invitado", lastLoginAt: null, confidentialityAccepted: false },
];
const T = { recepcion: ["inst.agenda.view", "inst.agenda.manage"], cobros: ["inst.billing.view"] };
const view = (m: InstMe) => renderToStaticMarkup(<InstUsersView me={m} users={users} templates={T} msg="" setMsg={() => undefined} reload={() => undefined} />);

describe("Instituciones F4 (web)", () => {
  it("dueño ve usuarios, confidencialidad y puede invitar administradores", () => {
    const h = view(me("owner"));
    for (const s of ["Dueño", "Auxiliar", "Administrador", "Aceptado", "Sin aceptar", "Recepción", "Facturación", "historias clínicas"]) assert.ok(h.includes(s), s);
    assert.ok(!/PENDIENTE/.test(h));
  });
  it("administrador: sin opción de administrador, solo plantillas y permisos que tiene; no revoca administradores", () => {
    const h = view(me("admin", ["inst.agenda.view"]));
    assert.ok(!h.includes('value="admin"'));
    assert.ok(!h.includes("Recepción") && !h.includes("Facturación"));
    assert.ok(h.includes("Ver la agenda") && !h.includes("Gestionar citas"));
    assert.equal((h.match(/Revocar/g) ?? []).length, 1);
  });
  it("documentos por aceptar muestran el texto literal y versión", () => {
    const h = renderToStaticMarkup(<InstLegalList docs={[{ document: "confidencialidad", title: "Acuerdo de Confidencialidad para Auxiliares", version: "1.0", text: "Texto literal", textHash: "h" }]} msg="" onAccept={() => undefined} />);
    for (const s of ["Acuerdo de Confidencialidad para Auxiliares", "Versión 1.0", "Texto literal", "He leído y acepto"]) assert.ok(h.includes(s), s);
  });
  it("activación y permisos", () => {
    assert.ok(renderToStaticMarkup(<MemoryRouter><InstActivatePage /></MemoryRouter>).includes("Activar su acceso"));
    assert.equal(hasPerm(me("owner"), "inst.billing.view"), true);
    assert.equal(hasPerm(me("staff", ["inst.agenda.view"]), "inst.billing.view"), false);
  });
});
