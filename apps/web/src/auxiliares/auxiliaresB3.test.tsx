import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { needsReauth, toggleChange, type MatrixRow } from "./permApi";

const row: MatrixRow = { membershipId: "m1", status: "activo", title: "Lic.", name: "Ana", template: "sin_permisos", self: false, cells: { ver_reportes: { state: "concedido" }, preparar_documentos: { state: "pendiente" } } };

describe("Auxiliares B3 (web)", () => {
  it("toggling a cell queues grant/revoke and toggling back cancels", () => {
    let c = toggleChange([], row, "ver_reportes", null);
    assert.deepEqual(c, [{ membershipId: "m1", permission: "ver_reportes", op: "revoke" }]);
    c = toggleChange(c, row, "ver_reportes", null);
    assert.deepEqual(c, []);
    c = toggleChange([], row, "preparar_documentos", "2026-12-01T03:59:59.000Z");
    assert.equal(c[0]!.op, "grant");
    assert.equal(c[0]!.expiresAt, "2026-12-01T03:59:59.000Z");
  });
  it("sensitive and critical permissions (or unknown) need re-authentication", () => {
    assert.equal(needsReauth({ key: "a", name: "", description: "", category: "", risk: "normal", ownerOnlyGrant: false }), false);
    assert.equal(needsReauth({ key: "b", name: "", description: "", category: "", risk: "sensible", ownerOnlyGrant: false }), true);
    assert.equal(needsReauth(undefined), true);
  });
});
