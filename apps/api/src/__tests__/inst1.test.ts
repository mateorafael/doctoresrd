/** Instituciones F1 (sin BD): flag apagado = nada montado; términos verbatim; can() del actor institución. */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import type { Server } from "node:http";
import { describe, it } from "node:test";
import { createApp } from "../app";
import { can } from "../auxiliares/can";
import { INST_TERMS_HASH, INST_TERMS_MD, INST_TERMS_VERSION } from "../instituciones/legal";
import type { InstActor } from "../instituciones/permissions";

async function withApp(env: Record<string, string | undefined>, fn: (base: string) => Promise<void>) {
  const old: Record<string, string | undefined> = {};
  for (const k of Object.keys(env)) {
    old[k] = process.env[k];
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
  const server: Server = await new Promise((r) => { const s = createApp().listen(0, "127.0.0.1", () => r(s)); });
  try {
    await fn(`http://127.0.0.1:${(server.address() as { port: number }).port}`);
  } finally {
    server.close();
    for (const k of Object.keys(old)) {
      if (old[k] === undefined) delete process.env[k];
      else process.env[k] = old[k];
    }
  }
}

describe("Instituciones F1", () => {
  it("flag apagado: /instituciones y /admin/instituciones no existen (404)", async () => {
    await withApp({ INSTITUCIONES_ENABLED: undefined }, async (base) => {
      for (const p of ["/instituciones/registro", "/instituciones/auth/login"]) assert.equal((await fetch(base + p, { method: "POST", headers: { "x-drd-csrf": "1" } })).status, 404);
      assert.ok([401, 404].includes((await fetch(base + "/admin/instituciones")).status)); // /admin/* guard; route not mounted
      assert.equal((await fetch(base + "/health")).status, 200);
    });
  });
  it("flag encendido: CSRF obligatorio y sesión requerida", async () => {
    await withApp({ INSTITUCIONES_ENABLED: "1" }, async (base) => {
      assert.equal((await fetch(base + "/instituciones/auth/login", { method: "POST" })).status, 403);
      assert.equal((await fetch(base + "/instituciones/auth/me")).status, 401);
      assert.equal((await fetch(base + "/admin/instituciones")).status, 401);
    });
  });
  it("términos v1.0 son copia exacta del texto de Compliance", () => {
    const p = "/workspace/doctoresrd-compliance/legal/instituciones/terminos-instituciones.md";
    assert.equal(INST_TERMS_VERSION, "1.0");
    assert.match(INST_TERMS_MD, /Versión 1\.0/);
    assert.equal(INST_TERMS_HASH, createHash("sha256").update(INST_TERMS_MD).digest("hex"));
    if (existsSync(p)) assert.equal(INST_TERMS_MD, readFileSync(p, "utf8"));
    const web = readFileSync(join(__dirname, "../../../web/src/legal/instituciones.ts"), "utf8");
    assert.ok(web.includes(JSON.stringify(INST_TERMS_MD)), "la copia web debe ser idéntica");
  });
  it("can(): solo su propia institución, solo inst.*, nunca clínico; dueño > admin > staff", async () => {
    const mk = (role: InstActor["role"], permissions: string[] = [], approved = true): InstActor => ({ kind: "institution", id: "u", institutionId: "A", role, permissions, approved });
    const own = { chainKey: "institution:A" }, other = { chainKey: "institution:B" };
    assert.equal(await can(mk("owner"), "inst.profile.edit" as never, own), true);
    assert.equal(await can(mk("owner"), "inst.profile.edit" as never, other), false);
    assert.equal(await can(mk("owner"), "ver_historial_clinico" as never, own), false);
    assert.equal(await can(mk("owner"), "fact_ver_encuentros" as never, own), false);
    assert.equal(await can(mk("owner"), "inst.users.manage" as never, own), true);
    assert.equal(await can(mk("admin", ["inst.users.manage"]), "inst.users.manage" as never, own), false);
    assert.equal(await can(mk("admin"), "inst.staff.manage" as never, own), true);
    assert.equal(await can(mk("staff"), "inst.staff.manage" as never, own), false);
    assert.equal(await can(mk("staff", ["inst.agenda.view"]), "inst.agenda.view" as never, own), true);
    assert.equal(await can(mk("staff", ["inst.agenda.view"]), "inst.billing.view" as never, own), false);
    assert.equal(await can(mk("owner", [], false), "inst.profile.edit" as never, own), false);
    assert.equal(await can(mk("owner"), "inst.profile.edit" as never, {}), false);
  });
});
