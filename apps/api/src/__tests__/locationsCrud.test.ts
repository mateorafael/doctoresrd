import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { Server } from "node:http";
import express from "express";
import { doctors, getDoctor } from "../data/fake";
import { signToken } from "../middleware/auth";
import { doctorsRouter } from "../routes/doctors";
import { LOCATION_ERROR_MESSAGES, parseLocationInput } from "../services/locationInput";

/**
 * Item 14: "Agregar consultorio no funciona". Adding a consultorio must work
 * with just name + address (no city, no coordinates), show up everywhere the
 * doctor's locations are read, and be editable/removable. Bad input gets a
 * clear Spanish 400 instead of being silently dropped.
 */

type Call = (
  method: string,
  path: string,
  body?: unknown,
  doctorId?: string | null
) => Promise<{ status: number; json: any }>;

async function withApp(run: (call: Call) => Promise<void>): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use("/doctors", doctorsRouter);
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  const base = `http://127.0.0.1:${addr.port}`;
  const call: Call = async (method, path, body, doctorId = "doc-1") => {
    const res = await fetch(`${base}/doctors${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(doctorId
          ? {
              Authorization: `Bearer ${signToken({
                sub: doctorId,
                role: "doctor",
                email: `${doctorId}@example.com`,
              })}`,
            }
          : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() };
  };
  try {
    await run(call);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const snapshots = new Map<string, string>();
function snapshot(id: string) {
  const doc = getDoctor(id)!;
  if (!snapshots.has(id)) snapshots.set(id, JSON.stringify(doc));
  return doc;
}
afterEach(() => {
  for (const [id, json] of snapshots) {
    const idx = doctors.findIndex((d) => d.id === id);
    doctors[idx] = JSON.parse(json);
  }
  snapshots.clear();
});

describe("POST /doctors/me/locations (add consultorio)", () => {
  it("adds with only name + address (exact payload the web editor sends) and it shows everywhere", async () => {
    snapshot("doc-1");
    await withApp(async (call) => {
      const before = (await call("GET", "/me/locations")).json.length;
      const created = await call("POST", "/me/locations", {
        name: "Consultorio Zona Colonial",
        address: "Calle El Conde 55",
        city: "",
        phone: null,
        lat: null,
        lng: null,
      });
      assert.equal(created.status, 201, JSON.stringify(created.json));
      assert.equal(created.json.name, "Consultorio Zona Colonial");
      assert.equal(created.json.address, "Calle El Conde 55");
      assert.equal(created.json.city, undefined);
      assert.equal(created.json.phone, undefined);
      assert.equal(created.json.lat, undefined);
      assert.equal(created.json.lng, undefined);
      const id = created.json.id;
      assert.match(id, /^loc-/);

      // Editor list after reload.
      const mine = await call("GET", "/me/locations");
      assert.equal(mine.json.length, before + 1);
      assert.ok(mine.json.some((l: any) => l.id === id));
      // Full profile (what the doctor area loads on reload).
      const me = await call("GET", "/me");
      assert.ok(me.json.locations.some((l: any) => l.id === id));
      // Public profile + public locations dropdown.
      const pub = await call("GET", "/doc-1", undefined, null);
      assert.ok(pub.json.locations.some((l: any) => l.id === id && l.name === "Consultorio Zona Colonial"));
      const pubLocs = await call("GET", "/doc-1/locations", undefined, null);
      assert.ok(pubLocs.json.some((l: any) => l.id === id));
      // Schedule editor can use it right away.
      const avail = await call("PUT", "/me/availability", {
        locationId: id,
        weekStart: "2026-09-28",
        enabledStarts: [],
      });
      assert.notEqual(avail.status, 400, JSON.stringify(avail.json));
      assert.notEqual(avail.status, 404, JSON.stringify(avail.json));
    });
  });

  it("works without a city key at all and keeps the optional city when given", async () => {
    snapshot("doc-1");
    await withApp(async (call) => {
      const a = await call("POST", "/me/locations", { name: "A", address: "Calle 1" });
      assert.equal(a.status, 201);
      const b = await call("POST", "/me/locations", {
        name: "B",
        address: "Calle 2",
        city: "  Piantini ",
        phone: " 809-555-0000 ",
      });
      assert.equal(b.status, 201);
      assert.equal(b.json.city, "Piantini");
      assert.equal(b.json.phone, "809-555-0000");
    });
  });

  it("stores valid coordinates (numbers or strings, comma decimals) so distance search can use them", async () => {
    snapshot("doc-1");
    await withApp(async (call) => {
      const a = await call("POST", "/me/locations", { name: "A", address: "X", lat: 18.4735, lng: -69.8845 });
      assert.equal(a.status, 201);
      assert.deepEqual([a.json.lat, a.json.lng], [18.4735, -69.8845]);
      const b = await call("POST", "/me/locations", { name: "B", address: "Y", lat: "18,5", lng: "-69,9" });
      assert.equal(b.status, 201);
      assert.deepEqual([b.json.lat, b.json.lng], [18.5, -69.9]);
      const near = await call("GET", "/?lat=18.4735&lng=-69.8845&radiusMiles=5", undefined, null);
      assert.equal(near.status, 200);
    });
  });

  it("rejects missing name/address with a Spanish message and saves nothing", async () => {
    snapshot("doc-1");
    await withApp(async (call) => {
      const before = (await call("GET", "/me/locations")).json.length;
      for (const body of [{ name: "Solo nombre" }, { address: "Solo dirección" }, { name: "  ", address: "  " }, {}]) {
        const res = await call("POST", "/me/locations", body);
        assert.equal(res.status, 400);
        assert.equal(res.json.code, "LOCATION_FIELDS_REQUIRED");
        assert.equal(res.json.error, "Escribe el nombre y la dirección del consultorio.");
      }
      assert.equal((await call("GET", "/me/locations")).json.length, before);
    });
  });

  it("rejects half or invalid coordinates instead of silently dropping them", async () => {
    snapshot("doc-1");
    await withApp(async (call) => {
      const half = await call("POST", "/me/locations", { name: "A", address: "X", lat: 18.4, lng: null });
      assert.equal(half.status, 400);
      assert.equal(half.json.code, "LOCATION_COORDS_INCOMPLETE");
      assert.match(half.json.error, /latitud y la longitud juntas/);
      for (const [lat, lng] of [["abc", -69.9], [95, -69.9], [18.4, 200]]) {
        const bad = await call("POST", "/me/locations", { name: "A", address: "X", lat, lng });
        assert.equal(bad.status, 400);
        assert.equal(bad.json.code, "LOCATION_INVALID_COORDS");
        assert.match(bad.json.error, /Coordenadas inválidas/);
      }
    });
  });

  it("requires a doctor session", async () => {
    await withApp(async (call) => {
      const res = await call("POST", "/me/locations", { name: "A", address: "X" }, null);
      assert.equal(res.status, 401);
    });
  });
});

describe("PUT/DELETE /doctors/me/locations/:id (edit + remove)", () => {
  it("edits name, adds then clears coordinates, and clears the optional city", async () => {
    snapshot("doc-1");
    await withApp(async (call) => {
      const { json: loc } = await call("POST", "/me/locations", { name: "A", address: "X", city: "Gazcue" });
      const put1 = await call("PUT", `/me/locations/${loc.id}`, {
        name: "A2",
        address: "X2",
        city: "",
        phone: null,
        lat: 18.47,
        lng: -69.93,
      });
      assert.equal(put1.status, 200);
      assert.equal(put1.json.name, "A2");
      assert.equal(put1.json.address, "X2");
      assert.equal(put1.json.city, undefined);
      assert.deepEqual([put1.json.lat, put1.json.lng], [18.47, -69.93]);
      // The editor sends null for emptied coordinate boxes: that clears the pin.
      const put2 = await call("PUT", `/me/locations/${loc.id}`, { name: "A2", address: "X2", lat: null, lng: null });
      assert.equal(put2.status, 200);
      assert.equal(put2.json.lat, undefined);
      assert.equal(put2.json.lng, undefined);
      // A partial update leaves other fields alone.
      const put3 = await call("PUT", `/me/locations/${loc.id}`, { phone: "809" });
      assert.equal(put3.json.name, "A2");
      assert.equal(put3.json.phone, "809");
      const pub = await call("GET", "/doc-1", undefined, null);
      assert.ok(pub.json.locations.some((l: any) => l.id === loc.id && l.name === "A2"));
    });
  });

  it("rejects blanking the name/address or bad coordinates, leaving the consultorio untouched", async () => {
    snapshot("doc-1");
    await withApp(async (call) => {
      const blank = await call("PUT", "/me/locations/loc-1", { address: "   " });
      assert.equal(blank.status, 400);
      assert.equal(blank.json.code, "LOCATION_FIELDS_REQUIRED");
      const bad = await call("PUT", "/me/locations/loc-1", { lat: 18.4, lng: "x" });
      assert.equal(bad.status, 400);
      assert.equal(bad.json.code, "LOCATION_INVALID_COORDS");
      const loc1 = getDoctor("doc-1")!.locations.find((l) => l.id === "loc-1")!;
      assert.equal(loc1.address, "Av. Winston Churchill 1099");
      assert.equal(loc1.lat, 18.4725);
    });
  });

  it("removes a consultorio (and its hours) and 404s in Spanish for unknown ids", async () => {
    snapshot("doc-1");
    await withApp(async (call) => {
      const { json: loc } = await call("POST", "/me/locations", { name: "Temporal", address: "X" });
      const del = await call("DELETE", `/me/locations/${loc.id}`);
      assert.equal(del.status, 200);
      assert.deepEqual(del.json, { ok: true, id: loc.id });
      assert.ok(!(await call("GET", "/me/locations")).json.some((l: any) => l.id === loc.id));
      const again = await call("DELETE", `/me/locations/${loc.id}`);
      assert.equal(again.status, 404);
      assert.equal(again.json.error, "Consultorio no encontrado");
      const put = await call("PUT", `/me/locations/${loc.id}`, { name: "Z" });
      assert.equal(put.status, 404);
    });
  });
});

describe("parseLocationInput", () => {
  it("messages are Spanish", () => {
    for (const m of Object.values(LOCATION_ERROR_MESSAGES)) assert.match(m, /consultorio|latitud|Coordenadas/);
  });
  it("create requires name + address; partial does not", () => {
    assert.equal(parseLocationInput({}, { partial: false }).ok, false);
    assert.equal(parseLocationInput({}, { partial: true }).ok, true);
    assert.equal(parseLocationInput(null, { partial: false }).ok, false);
  });
  it("blank coordinates mean 'no map location'", () => {
    const r = parseLocationInput({ name: "A", address: "B", lat: "", lng: "" }, { partial: false });
    assert.ok(r.ok && r.value.lat === undefined && r.value.lng === undefined);
  });
});
