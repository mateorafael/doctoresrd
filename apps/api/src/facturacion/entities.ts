/**
 * Billing entity setup (Facturación activation): legal name, RNC/cédula,
 * license number, address, logo and stamp images, and accepted ARS.
 */
import type { FactBillingEntity } from "@prisma/client";
import { getFacility } from "../data/accountStore";
import { getDoctor } from "../data/fake";
import { invalid } from "./context";
import { factDb } from "./db";

/** Public shape (no image bytes). */
export function entityView(e: FactBillingEntity) {
  return {
    id: e.id,
    type: e.type,
    name: e.name,
    rnc: e.rnc,
    cedula: e.cedula,
    licenseNumber: e.licenseNumber,
    address: e.address,
    phone: e.phone,
    hasLogo: !!e.logo,
    hasStamp: !!e.stamp,
    settings: e.settings,
    active: e.active,
    createdAt: e.createdAt,
  };
}

/** Activation: create the entity prefilled from the existing Doctor / Facility profile. */
export async function activateEntity(ownerType: "doctor" | "pharmacy" | "laboratory", ownerId: string, chainKey: string): Promise<{ entity: FactBillingEntity; created: boolean }> {
  const db = factDb();
  const existing = await db.factBillingEntity.findUnique({ where: { chainKey } });
  if (existing) {
    if (!existing.active) return { entity: await db.factBillingEntity.update({ where: { id: existing.id }, data: { active: true } }), created: false };
    return { entity: existing, created: false };
  }
  let base: Partial<FactBillingEntity> = {};
  if (ownerType === "doctor") {
    const d = getDoctor(ownerId);
    const loc = d?.locations?.[0];
    base = { name: d?.name ?? "Médico", address: loc ? [loc.address, loc.city].filter(Boolean).join(", ") : null };
  } else {
    const f = getFacility(ownerId);
    base = { name: f?.name ?? (ownerType === "pharmacy" ? "Farmacia" : "Laboratorio"), rnc: f?.rnc ?? null, address: f?.address ?? null, phone: f?.phone ?? null, licenseNumber: f?.licenseNumber ?? null };
  }
  try {
    const entity = await db.factBillingEntity.create({
      data: { type: ownerType, ownerType, ownerId, chainKey, name: base.name!, rnc: base.rnc ?? null, address: base.address ?? null, phone: base.phone ?? null, licenseNumber: base.licenseNumber ?? null },
    });
    return { entity, created: true };
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return { entity: (await db.factBillingEntity.findUnique({ where: { chainKey } }))!, created: false };
    throw e;
  }
}

/** Digits only. */
const digits = (v: unknown) => (typeof v === "string" ? v.replace(/\D/g, "") : "");
/** Trimmed text up to max chars, or null. */
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) || null : null);

/** Validates an uploaded logo/stamp image (data URL → bytes and MIME type). */
function image(v: unknown, field: string): { bytes: Buffer; mime: string } | null {
  if (v === null) return null;
  const m = typeof v === "string" ? /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(v) : null;
  if (!m) throw invalid(`${field}: debe ser una imagen PNG o JPEG.`);
  const bytes = Buffer.from(m[2], "base64");
  if (bytes.length > 300_000) throw invalid(`${field}: máximo 300 KB.`);
  return { bytes, mime: m[1] };
}

/** Validated patch of fiscal data (owner only). RNC 9 dígitos; cédula 11 (spec: médico puede usar cédula). */
export function parseEntityPatch(b: Record<string, unknown>) {
  const data: Record<string, unknown> = {};
  if ("name" in b) {
    const n = text(b.name, 160);
    if (!n) throw invalid("El nombre es obligatorio.");
    data.name = n;
  }
  if ("rnc" in b) {
    const r = digits(b.rnc);
    if (r && r.length !== 9 && r.length !== 11) throw invalid("RNC inválido (9 u 11 dígitos).");
    data.rnc = r || null;
  }
  if ("cedula" in b) {
    const c = digits(b.cedula);
    if (c && c.length !== 11) throw invalid("Cédula inválida (11 dígitos).");
    data.cedula = c || null;
  }
  for (const [k, max] of [["licenseNumber", 60], ["address", 300], ["phone", 30]] as const) if (k in b) data[k] = text(b[k], max);
  if ("logo" in b) {
    const i = image(b.logo, "Logo");
    data.logo = i?.bytes ?? null;
    data.logoMime = i?.mime ?? null;
  }
  if ("stamp" in b) {
    const i = image(b.stamp, "Sello");
    data.stamp = i?.bytes ?? null;
    data.stampMime = i?.mime ?? null;
  }
  return data;
}
