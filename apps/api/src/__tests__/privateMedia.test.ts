import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { createApp } from "../app";
import { setMediaStore, type MediaStore } from "../services/media";
import { MEDIA_URL_BUCKET_MS, signMediaUrl, verifyMediaSignature } from "../services/mediaSigning";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const store: MediaStore = {
  storage: "database",
  async save() {
    throw new Error("unused");
  },
  async get(id: string) {
    if (id === "img-doc.png") return { mimeType: "image/png", data: PNG, ownerType: "doctor" };
    if (id === "img-fac.png") return { mimeType: "image/png", data: PNG, ownerType: "facility" };
    if (id === "img-pat.png") return { mimeType: "image/png", data: PNG, ownerType: "patient" };
    return null;
  },
};

let server: Server;
let base = "";
before(async () => {
  setMediaStore(store);
  const app = createApp();
  server = await new Promise((r) => {
    const s = app.listen(0, "127.0.0.1", () => r(s));
  });
  const a = server.address();
  if (!a || typeof a === "string") throw new Error("no address");
  base = `http://127.0.0.1:${a.port}`;
});
after(async () => {
  setMediaStore(null);
  await new Promise<void>((r) => server.close(() => r()));
});

describe("GET /media/:id — patient photos are private", () => {
  it("doctor and facility images stay public and cacheable", async () => {
    for (const id of ["img-doc.png", "img-fac.png"]) {
      const r = await fetch(`${base}/media/${id}`);
      assert.equal(r.status, 200);
      assert.match(r.headers.get("cache-control") ?? "", /public/);
    }
  });

  it("a patient image needs a valid, unexpired signature", async () => {
    assert.equal((await fetch(`${base}/media/img-pat.png`)).status, 404);
    const signed = signMediaUrl(`${base}/media/img-pat.png`)!;
    const ok = await fetch(signed);
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get("cache-control") ?? "", /^private, max-age=\d+$/);
    assert.equal((await fetch(signed.replace(/sig=.{4}/, "sig=AAAA"))).status, 404);
    // A signature for another id doesn't open this one.
    const other = new URL(signMediaUrl(`${base}/media/img-doc.png`)!);
    assert.equal((await fetch(`${base}/media/img-pat.png${other.search}`)).status, 404);
    // Expired.
    const old = new URL(signMediaUrl(`${base}/media/img-pat.png`, Date.now() - 3 * MEDIA_URL_BUCKET_MS)!);
    assert.equal((await fetch(`${base}/media/img-pat.png${old.search}`)).status, 404);
  });

  it("signing: stable within the hour, only /media URLs, re-signs a signed URL", () => {
    const t = Date.UTC(2026, 9, 24, 10, 5);
    const a = signMediaUrl("https://api.x/media/img-1.jpg", t)!;
    assert.equal(a, signMediaUrl("https://api.x/media/img-1.jpg", t + 30 * 60_000));
    assert.equal(signMediaUrl(a, t), a);
    assert.equal(signMediaUrl("https://i.pravatar.cc/300?u=x", t), "https://i.pravatar.cc/300?u=x");
    assert.equal(signMediaUrl(null, t), null);
    const u = new URL(a);
    assert.ok(verifyMediaSignature("img-1.jpg", u.searchParams.get("exp"), u.searchParams.get("sig"), t) > 3600);
    assert.equal(verifyMediaSignature("img-1.jpg", u.searchParams.get("exp"), u.searchParams.get("sig"), t + 3 * MEDIA_URL_BUCKET_MS), 0);
    assert.equal(verifyMediaSignature("img-1.jpg", "99999999999", "x", t), 0);
  });
});
