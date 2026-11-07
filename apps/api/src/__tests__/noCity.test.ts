import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { Server } from "node:http";
import express from "express";
import { doctorLocationLabel } from "@doctoresrd/shared";
import { doctors, getDoctor, isPubliclyListed, toSummary } from "../data/fake";
import { signToken } from "../middleware/auth";
import { doctorsRouter } from "../routes/doctors";

/**
 * Item 13: "Quitar ciudad, es redundante. Lo que importa es dónde queda el
 * hospital o consultorio." There is no doctor-level city: search works without
 * it, distance uses consultorio coordinates, and place labels come from the
 * consultorio(s).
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
  const call: Call = async (method, path, body, doctorId = null) => {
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

/** Piantini (loc-2 of doc-1). */
const PIANTINI = { lat: 18.4665, lng: -69.9435 };

// Restore any doctor we mutate so other tests see the original fixtures.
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

describe("no doctor-level city", () => {
  it("doctor profiles and summaries carry no city field", () => {
    for (const d of doctors) {
      assert.equal("city" in d, false, `${d.id} should not have a doctor city`);
      assert.equal("city" in toSummary(d), false);
    }
  });

  it("summary place label comes from the primary consultorio", () => {
    const s = toSummary(getDoctor("doc-1")!);
    assert.equal(s.locationLabel, "Clínica del Corazón · Santo Domingo");
  });

  it("doctor without consultorio shows no place label", () => {
    const doc = snapshot("doc-6");
    doc.verificationStatus = "verified";
    doc.locations = [];
    assert.equal(toSummary(doc).locationLabel, undefined);
    assert.equal(doctorLocationLabel([]), undefined);
  });
});

describe("GET /doctors without city", () => {
  it("nationwide search works with no city param (and no geo)", async () => {
    await withApp(async (call) => {
      const r = await call("GET", "/");
      assert.equal(r.status, 200);
      const ids = r.json.map((d: any) => d.id).sort();
      const expected = doctors.filter((d) => isPubliclyListed(d)).map((d) => d.id).sort();
      assert.deepEqual(ids, expected);
      for (const d of r.json) {
        assert.equal("city" in d, false);
        assert.equal(typeof d.locationLabel, "string");
      }
    });
  });

  it("other filters still work without city", async () => {
    await withApp(async (call) => {
      const r = await call("GET", "/?specialty=spec-cardiology");
      assert.equal(r.status, 200);
      assert.deepEqual(r.json.map((d: any) => d.id), ["doc-1"]);
    });
  });

  it("ignores a legacy city param instead of filtering by it", async () => {
    await withApp(async (call) => {
      const all = await call("GET", "/");
      const legacy = await call("GET", "/?city=Santiago");
      assert.equal(legacy.status, 200);
      assert.deepEqual(
        legacy.json.map((d: any) => d.id).sort(),
        all.json.map((d: any) => d.id).sort()
      );
    });
  });

  it("radius search uses consultorio coordinates and labels the nearest one", async () => {
    await withApp(async (call) => {
      const r = await call(
        "GET",
        `/?lat=${PIANTINI.lat}&lng=${PIANTINI.lng}&radiusKm=5`
      );
      assert.equal(r.status, 200);
      const ids = r.json.map((d: any) => d.id);
      assert.ok(ids.includes("doc-1"));
      assert.ok(!ids.includes("doc-2"), "Santiago consultorio is far away");
      const doc1 = r.json.find((d: any) => d.id === "doc-1");
      assert.equal(doc1.locationLabel, "Centro Médico Piantini · Santo Domingo");
    });
  });

  it("moving the consultorio pin (not any city) changes radius results", async () => {
    // doc-2's consultorio says Santiago; move its pin next to the patient in SD.
    const doc = snapshot("doc-2");
    doc.verificationStatus = "verified";
    doc.locations = doc.locations.map((l) => ({ ...l, lat: PIANTINI.lat, lng: PIANTINI.lng }));
    await withApp(async (call) => {
      const r = await call(
        "GET",
        `/?lat=${PIANTINI.lat}&lng=${PIANTINI.lng}&radiusKm=5`
      );
      assert.ok(r.json.map((d: any) => d.id).includes("doc-2"));
    });
  });

  it("doctor without consultorio: excluded by radius, listed nationwide without label", async () => {
    const doc = snapshot("doc-6");
    doc.verificationStatus = "verified";
    doc.locations = [];
    await withApp(async (call) => {
      const near = await call(
        "GET",
        `/?lat=${PIANTINI.lat}&lng=${PIANTINI.lng}&radiusKm=5`
      );
      assert.ok(!near.json.map((d: any) => d.id).includes("doc-6"));
      const all = await call("GET", "/");
      const d6 = all.json.find((d: any) => d.id === "doc-6");
      assert.ok(d6, "still listed nationwide");
      assert.equal(d6.locationLabel, undefined);
    });
  });
});

describe("profile save without city", () => {
  it("POST /me/profile succeeds with no city and ignores a sent city", async () => {
    snapshot("doc-3");
    await withApp(async (call) => {
      const ok = await call("POST", "/me/profile", { name: "Dr. Sin Ciudad" }, "doc-3");
      assert.equal(ok.status, 200);
      assert.equal(ok.json.name, "Dr. Sin Ciudad");
      assert.equal("city" in ok.json, false);
      assert.equal(ok.json.locationLabel, "Pediatría Este · Santo Domingo Este");

      const legacy = await call("POST", "/me/profile", { city: "Santiago" }, "doc-3");
      assert.equal(legacy.status, 200);
      assert.equal("city" in legacy.json, false);
      assert.equal("city" in getDoctor("doc-3")!, false);
    });
  });

  it("saves consultorios without a city part", async () => {
    snapshot("doc-3");
    await withApp(async (call) => {
      const r = await call(
        "POST",
        "/me/profile",
        {
          locations: [
            { id: "loc-4", name: "Pediatría Este", address: "Av. España 88", lat: 18.4881, lng: -69.857 },
          ],
        },
        "doc-3"
      );
      assert.equal(r.status, 200);
      assert.equal(r.json.locations[0].city, undefined);
      assert.equal(r.json.locationLabel, "Pediatría Este · Av. España 88");
    });
  });

  it("POST /me/locations needs name + address only; PUT can clear city", async () => {
    snapshot("doc-3");
    await withApp(async (call) => {
      const created = await call(
        "POST",
        "/me/locations",
        { name: "Hospital General", address: "Av. Charles de Gaulle 10", lat: 18.5, lng: -69.85 },
        "doc-3"
      );
      assert.equal(created.status, 201);
      assert.equal(created.json.city, undefined);

      const missing = await call("POST", "/me/locations", { name: "Sin dirección" }, "doc-3");
      assert.equal(missing.status, 400);
      assert.equal(missing.json.code, "LOCATION_FIELDS_REQUIRED");

      const cleared = await call("PUT", "/me/locations/loc-4", { city: "" }, "doc-3");
      assert.equal(cleared.status, 200);
      assert.equal(cleared.json.city, undefined);
    });
  });
});
