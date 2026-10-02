/**
 * Doctor photo / cover uploads.
 *
 *  - Fake mode (USE_FAKE_DATA=true): files under ./uploads, served at /uploads/…
 *    (unchanged behavior; lost when the container is replaced).
 *  - Database mode (Step 16): image bytes in Postgres (media_assets.data, bytea),
 *    served at GET /media/:id with long-lived cache headers. Acceptable for
 *    profile images (≤5 MB, one photo + one cover per doctor; older ones are
 *    deleted on replace). Move to object storage (S3/R2/InstaCloud storage) when
 *    traffic grows.
 */
import fs from "fs";
import path from "path";
import type { Request } from "express";
import { useFakeData } from "../config/dataMode";
import { newEntityId } from "../data/ids";

export type MediaKind = "photo" | "cover";

export const MAX_MEDIA_BYTES = 5 * 1024 * 1024;

export type SavedMedia = { url: string; id: string };

export interface MediaStore {
  readonly storage: "disk" | "database";
  save(input: { doctorId: string; kind: MediaKind; mimeType: string; data: Buffer; baseUrl: string }): Promise<SavedMedia>;
  get(id: string): Promise<{ mimeType: string; data: Buffer } | null>;
}

export function mediaExtension(mimeType: string): "png" | "webp" | "jpg" {
  const m = String(mimeType || "");
  return m.includes("png") ? "png" : m.includes("webp") ? "webp" : "jpg";
}

export function normalizedImageMime(mimeType: string): string {
  const ext = mediaExtension(mimeType);
  return ext === "jpg" ? "image/jpeg" : `image/${ext}`;
}

/** Public base URL of this API (PUBLIC_API_URL, else the request host behind the proxy). */
export function publicApiBase(req: Request): string {
  const configured = process.env.PUBLIC_API_URL?.trim();
  if (configured) return configured.replace(/\/$/, "");
  const host = req.get("host") || "localhost";
  const proto = String(req.get("x-forwarded-proto") || req.protocol || "http").split(",")[0]!.trim();
  return `${proto}://${host}`;
}

export class DiskMediaStore implements MediaStore {
  readonly storage = "disk" as const;
  async save(input: { doctorId: string; kind: MediaKind; mimeType: string; data: Buffer; baseUrl: string }): Promise<SavedMedia> {
    const dir = path.join(process.cwd(), "uploads");
    fs.mkdirSync(dir, { recursive: true });
    const prefix = input.kind === "cover" ? "cover-" : "";
    const file = `${prefix}${input.doctorId}-${Date.now()}.${mediaExtension(input.mimeType)}`;
    fs.writeFileSync(path.join(dir, file), input.data);
    return { id: file, url: `${input.baseUrl}/uploads/${file}` };
  }
  async get(): Promise<null> {
    return null;
  }
}

type MediaDelegate = {
  create(args: unknown): Promise<unknown>;
  deleteMany(args: unknown): Promise<unknown>;
  findUnique(args: unknown): Promise<{ mimeType: string; data: Uint8Array } | null>;
};

export class PrismaMediaStore implements MediaStore {
  readonly storage = "database" as const;
  constructor(private readonly table: MediaDelegate) {}
  async save(input: { doctorId: string; kind: MediaKind; mimeType: string; data: Buffer; baseUrl: string }): Promise<SavedMedia> {
    const id = `${newEntityId("img")}.${mediaExtension(input.mimeType)}`;
    await this.table.create({
      data: {
        id,
        doctorId: input.doctorId,
        kind: input.kind,
        mimeType: normalizedImageMime(input.mimeType),
        byteSize: input.data.length,
        data: input.data,
      },
    });
    // One current image per doctor and kind: drop the older ones.
    await this.table.deleteMany({ where: { doctorId: input.doctorId, kind: input.kind, id: { not: id } } });
    return { id, url: `${input.baseUrl}/media/${id}` };
  }
  async get(id: string): Promise<{ mimeType: string; data: Buffer } | null> {
    const row = await this.table.findUnique({ where: { id }, select: { mimeType: true, data: true } } as unknown);
    return row ? { mimeType: row.mimeType, data: Buffer.from(row.data) } : null;
  }
}

let store: MediaStore | null = null;

export function getMediaStore(): MediaStore {
  if (!store) {
    if (useFakeData) store = new DiskMediaStore();
    else {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { prisma } = require("../db/prisma") as typeof import("../db/prisma");
      store = new PrismaMediaStore(prisma.mediaAsset as unknown as MediaDelegate);
    }
  }
  return store;
}

export function setMediaStore(next: MediaStore | null): void {
  store = next;
}
