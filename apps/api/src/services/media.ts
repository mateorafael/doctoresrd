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
import type { Request, Response } from "express";
import { useFakeData } from "../config/dataMode";
import { newEntityId } from "../data/ids";
import { optimizeImage } from "./imageOptimize";

/** Doctor image kinds. */
export type MediaKind = "photo" | "cover";

/** Max upload size (5 MB). */
export const MAX_MEDIA_BYTES = 5 * 1024 * 1024;

/** URL and id of a stored image. */
export type SavedMedia = { url: string; id: string };

/** Who owns an upload (EMR phase 1: patients and facilities have a photo too). */
export type MediaOwnerType = "doctor" | "patient" | "facility";

/** Image to store. */
export type MediaSaveInput = {
  /** Owner id (doctor, patient or facility id; the name predates EMR accounts). */
  doctorId: string;
  ownerType?: MediaOwnerType;
  kind: MediaKind;
  mimeType: string;
  data: Buffer;
  baseUrl: string;
};

/** Image storage backend. */
export interface MediaStore {
  readonly storage: "disk" | "database";
  save(input: MediaSaveInput): Promise<SavedMedia>;
  get(id: string): Promise<{ mimeType: string; data: Buffer; ownerType?: string } | null>;
  /**
   * Admin purge: removes every image owned by these accounts (`urls` = the profile
   * photo / cover URLs, used by the disk store). `tx` = the purge's Prisma transaction.
   */
  purgeOwned?(owners: Array<{ ownerType: MediaOwnerType; ownerId: string }>, urls: string[], tx?: unknown): Promise<number>;
}

/** The only image types accepted and served (no SVG: it can carry scripts). */
const ALLOWED_IMAGE_MIME = ["image/jpeg", "image/png", "image/webp"] as const;
type AllowedImageMime = (typeof ALLOWED_IMAGE_MIME)[number];

/**
 * Detect the real image type from its first bytes (magic numbers). The
 * client-declared mimeType is ignored: an HTML/SVG/script payload labelled
 * "image/png" is rejected here.
 */
export function sniffImageMime(buf: Buffer): AllowedImageMime | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    buf.length >= 12 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

/** Image types we serve. */
export function isServableImageMime(mime: string): mime is AllowedImageMime {
  return (ALLOWED_IMAGE_MIME as readonly string[]).includes(mime);
}

/**
 * Headers for user-uploaded images (/media/:id and /uploads/*): never sniffed as
 * another type, never rendered as a document, loadable as <img> from the web app.
 */
export function setMediaSecurityHeaders(res: Response): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Disposition", "inline");
  res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
}

/** File extension for a MIME type. */
function mediaExtension(mimeType: string): "png" | "webp" | "jpg" {
  const m = String(mimeType || "");
  return m.includes("png") ? "png" : m.includes("webp") ? "webp" : "jpg";
}

/** Normalized MIME type. */
function normalizedImageMime(mimeType: string): string {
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

/** Resize / re-encode / strip metadata before storing (avatars 512 px, covers 1600 px). */
async function optimizedInput(input: MediaSaveInput): Promise<MediaSaveInput> {
  const o = await optimizeImage(input.data, input.mimeType, input.kind === "cover" ? "photo" : "avatar");
  return o.changed ? { ...input, data: o.data, mimeType: o.mimeType } : input;
}

class DiskMediaStore implements MediaStore {
  readonly storage = "disk" as const;
  async save(raw: MediaSaveInput): Promise<SavedMedia> {
    const input = await optimizedInput(raw);
    const dir = path.join(process.cwd(), "uploads");
    fs.mkdirSync(dir, { recursive: true });
    const prefix = input.kind === "cover" ? "cover-" : "";
    // Patient / facility photos get an unguessable name (the URL is the only key).
    const owner =
      (input.ownerType ?? "doctor") === "doctor" ? input.doctorId : newEntityId(input.ownerType === "patient" ? "p" : "f");
    const file = `${prefix}${owner}-${Date.now()}.${mediaExtension(input.mimeType)}`;
    fs.writeFileSync(path.join(dir, file), input.data);
    return { id: file, url: `${input.baseUrl}/uploads/${file}` };
  }
  async get(): Promise<null> {
    return null;
  }
  async purgeOwned(owners: Array<{ ownerType: MediaOwnerType; ownerId: string }>, urls: string[]): Promise<number> {
    const dir = path.join(process.cwd(), "uploads");
    const names = new Set<string>();
    for (const u of urls) {
      const m = /\/uploads\/([^/?#]+)$/.exec(u);
      if (m) names.add(decodeURIComponent(m[1]!));
    }
    if (fs.existsSync(dir)) {
      for (const file of fs.readdirSync(dir)) {
        if (owners.some((o) => o.ownerType === "doctor" && (file.startsWith(`${o.ownerId}-`) || file.startsWith(`cover-${o.ownerId}-`)))) names.add(file);
      }
    }
    let n = 0;
    for (const name of names) {
      if (name.includes("..") || name.includes("/") || name.includes("\\")) continue;
      const p = path.join(dir, name);
      if (fs.existsSync(p)) {
        fs.unlinkSync(p);
        n++;
      }
    }
    return n;
  }
}

type MediaDelegate = {
  create(args: unknown): Promise<unknown>;
  deleteMany(args: unknown): Promise<unknown>;
  findUnique(args: unknown): Promise<{ mimeType: string; data: Uint8Array; ownerType?: string | null } | null>;
};

class PrismaMediaStore implements MediaStore {
  readonly storage = "database" as const;
  constructor(private readonly table: MediaDelegate) {}
  async save(raw: MediaSaveInput): Promise<SavedMedia> {
    const input = await optimizedInput(raw);
    const id = `${newEntityId("img")}.${mediaExtension(input.mimeType)}`;
    const ownerType = input.ownerType ?? "doctor";
    const owner =
      ownerType === "doctor"
        ? { doctorId: input.doctorId, ownerType, ownerId: input.doctorId }
        : { doctorId: null, ownerType, ownerId: input.doctorId };
    await this.table.create({
      data: {
        id,
        ...owner,
        kind: input.kind,
        mimeType: normalizedImageMime(input.mimeType),
        byteSize: input.data.length,
        data: input.data,
      },
    });
    // One current image per doctor and kind: drop the older ones.
    await this.table.deleteMany({
      where:
        ownerType === "doctor"
          ? { doctorId: input.doctorId, kind: input.kind, id: { not: id } }
          : { ownerType, ownerId: input.doctorId, kind: input.kind, id: { not: id } },
    });
    return { id, url: `${input.baseUrl}/media/${id}` };
  }
  async get(id: string): Promise<{ mimeType: string; data: Buffer; ownerType?: string } | null> {
    const row = await this.table.findUnique({ where: { id }, select: { mimeType: true, data: true, ownerType: true } } as unknown);
    return row ? { mimeType: row.mimeType, data: Buffer.from(row.data), ownerType: row.ownerType ?? "doctor" } : null;
  }
  async purgeOwned(owners: Array<{ ownerType: MediaOwnerType; ownerId: string }>, _urls: string[], tx?: unknown): Promise<number> {
    const t = ((tx as { mediaAsset?: MediaDelegate } | undefined)?.mediaAsset ?? this.table) as MediaDelegate;
    const res = (await t.deleteMany({ where: { OR: owners.map((o) => ({ ownerType: o.ownerType, ownerId: o.ownerId })) } })) as { count?: number };
    return res.count ?? 0;
  }
}

let store: MediaStore | null = null;

/** Current image store. */
export function getMediaStore(): MediaStore {
  if (!store) {
    if (useFakeData) store = new DiskMediaStore();
    else {
       
      const { prisma } = require("../db/prisma") as typeof import("../db/prisma");
      store = new PrismaMediaStore(prisma.mediaAsset as unknown as MediaDelegate);
    }
  }
  return store;
}

/** Replaces the image store (tests, Worker setup). */
export function setMediaStore(next: MediaStore | null): void {
  store = next;
}
