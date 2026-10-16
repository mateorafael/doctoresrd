import assert from "node:assert/strict";
import { describe, it } from "node:test";
import sharp from "sharp";
import { optimizeImage } from "../services/imageOptimize";

async function noisy(w: number, h: number, fmt: "jpeg" | "png", exif = false) {
  const raw = Buffer.alloc(w * h * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 2654435761) >>> 24;
  let s = sharp(raw, { raw: { width: w, height: h, channels: 3 } });
  if (exif) s = s.withExif({ IFD0: { Copyright: "secret", Make: "Phone" }, IFD3: { GPSLatitudeRef: "N" } as never });
  return fmt === "jpeg" ? s.jpeg({ quality: 95 }).toBuffer() : s.png().toBuffer();
}

describe("optimizeImage", () => {
  it("caps avatars at 512px, converts to webp and shrinks the file", async () => {
    const src = await noisy(2000, 1000, "jpeg");
    const o = await optimizeImage(src, "image/jpeg", "avatar");
    assert.equal(o.changed, true);
    assert.equal(o.mimeType, "image/webp");
    const m = await sharp(o.data).metadata();
    assert.equal(Math.max(m.width!, m.height!), 512);
    assert.ok(o.data.length < src.length / 3);
  });

  it("general photos cap at 1600px, X-rays at 2400px (higher quality, bigger file)", async () => {
    const src = await noisy(3000, 2000, "jpeg");
    const g = await optimizeImage(src, "image/jpeg", "photo");
    const x = await optimizeImage(src, "image/jpeg", "xray");
    assert.equal((await sharp(g.data).metadata()).width, 1600);
    assert.equal((await sharp(x.data).metadata()).width, 2400);
    assert.ok(x.data.length > g.data.length);
  });

  it("never enlarges and leaves small clean images untouched (idempotent)", async () => {
    const src = await noisy(64, 64, "png");
    const o = await optimizeImage(src, "image/png", "photo");
    assert.equal(o.changed, false);
    assert.equal(o.data, src);
    const big = await optimizeImage(await noisy(2000, 2000, "jpeg"), "image/jpeg", "photo");
    const again = await optimizeImage(big.data, big.mimeType, "photo");
    assert.equal((await sharp(again.data).metadata()).width, 1600);
    assert.ok(again.data.length <= big.data.length);
  });

  it("strips EXIF/GPS metadata even from small files", async () => {
    const src = await noisy(300, 300, "jpeg", true);
    assert.ok((await sharp(src).metadata()).exif);
    const o = await optimizeImage(src, "image/jpeg", "photo");
    assert.equal(o.changed, true);
    const m = await sharp(o.data).metadata();
    assert.ok(!m.exif);
    assert.equal(m.width, 300);
  });

  it("returns undecodable bytes untouched", async () => {
    const junk = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01, 0x02]);
    const o = await optimizeImage(junk, "image/jpeg", "photo");
    assert.equal(o.changed, false);
    assert.equal(o.data, junk);
  });
});
