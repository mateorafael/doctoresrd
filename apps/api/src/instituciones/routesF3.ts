/**
 * F3 — perfil público y búsqueda.
 *  PATCH /instituciones/perfil-publico   (inst.profile.edit): descripción, horario, fotos (URLs https), servicios, ARS (texto libre)
 *  PATCH /instituciones/sedes/:id/ubicacion  (inst.profile.edit): lat/lng de la sede (mapa)
 *  GET   /instituciones/publico/buscar?q=&ciudad=&ars=&servicio=&tipo=
 *  GET   /instituciones/publico/institucion/:id   (perfil completo; reemplaza al de F2)
 */
import type { Prisma } from "@prisma/client";
import { Router } from "express";
import { instDb } from "./db";
import { instCsrf, requireInst } from "./auth";
import { instAudit, invalid, notFound, requireInstPerm, text, wrap } from "./common";
import { doctorCard, findDoctor, isListedDoctor } from "./doctors";
import { instChainKey } from "./permissions";

const INST_SERVICES = ["emergencia", "laboratorio", "imagenes", "farmacia"] as const;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_PHOTOS = 8, MAX_INSURERS = 60;

/** Validates opening hours per weekday. */
function parseHours(v: unknown): Record<string, unknown> | null {
  if (v === null) return null;
  if (typeof v !== "object" || Array.isArray(v)) throw invalid("Horario inválido.");
  const o = v as Record<string, unknown>;
  if (o["24h"] === true) return { "24h": true };
  const out: Record<string, { open: string; close: string }> = {};
  for (const [k, d] of Object.entries(o)) {
    if (!/^[0-6]$/.test(k) || !d || typeof d !== "object") throw invalid("Horario inválido.");
    const { open, close } = d as { open?: unknown; close?: unknown };
    if (typeof open !== "string" || typeof close !== "string" || !HHMM.test(open) || !HHMM.test(close) || open >= close) throw invalid("Horario inválido (HH:MM, apertura antes del cierre).");
    out[k] = { open, close };
  }
  return out;
}
/** Validates photo URLs (limited count). */
function parsePhotos(v: unknown): string[] {
  if (!Array.isArray(v) || v.length > MAX_PHOTOS) throw invalid(`Máximo ${MAX_PHOTOS} fotos.`);
  return v.map((u) => {
    if (typeof u !== "string" || u.length > 500) throw invalid("URL de foto inválida.");
    let url: URL;
    try { url = new URL(u); } catch { throw invalid("URL de foto inválida."); }
    if (url.protocol !== "https:" || url.username || url.password) throw invalid("Las fotos deben ser URLs https.");
    return url.toString();
  });
}
/** Lowercase without accents, for search. */
const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** An approved institution with its active sites, departments and active affiliations (as loaded below). */
type PublicInstitution = Prisma.InstInstitutionGetPayload<{ include: { sites: true; departments: true; affiliations: true } }>;

/** Public profile payload: only public fields, plus the listed doctors grouped by department (specialty folder). */
function publicFull(i: PublicInstitution) {
  const deps = new Map<string, string>(i.departments.map((d) => [d.id, d.name]));
  const doctors = i.affiliations
    .map((a) => ({ a, d: findDoctor(a.doctorId) }))
    .filter((x): x is { a: typeof x.a; d: NonNullable<typeof x.d> } => isListedDoctor(x.d))
    .map(({ a, d }) => ({ ...doctorCard(d), departmentId: a.departmentId ?? null, departmentName: a.departmentId ? deps.get(a.departmentId) ?? null : null }));
  return {
    id: i.id, name: i.name, kind: i.kind, city: i.city, address: i.address, phone: i.phone,
    description: i.description ?? null, hours: i.hours ?? null, photos: i.photos ?? [], services: i.services ?? [], insurers: i.insurers ?? [],
    sites: i.sites.map((s) => ({ id: s.id, name: s.name, address: s.address, city: s.city, phone: s.phone ?? null, lat: s.lat ?? null, lng: s.lng ?? null })),
    departments: i.departments.map((d) => ({ id: d.id, name: d.name })),
    doctors,
  };
}

/** Public profile and search routes. */
export function instF3Router(): Router {
  const r = Router();
  r.use(instCsrf);
  /** Edits the public profile. */
  r.patch("/perfil-publico", requireInst(), wrap(async (req, res) => {
    await requireInstPerm(req, "inst.profile.edit");
    const b = (req.body ?? {}) as Record<string, unknown>;
    const data: Record<string, unknown> = {};
    if ("description" in b) data.description = b.description === null || b.description === "" ? null : text(b.description, 2000) ?? (() => { throw invalid("Descripción inválida."); })();
    if ("hours" in b) data.hours = parseHours(b.hours);
    if ("photos" in b) data.photos = parsePhotos(b.photos);
    if ("services" in b) {
      if (!Array.isArray(b.services) || !b.services.every((s) => (INST_SERVICES as readonly string[]).includes(s as string))) throw invalid("Servicio inválido.");
      data.services = [...new Set(b.services as string[])];
    }
    if ("insurers" in b) {
      if (!Array.isArray(b.insurers) || b.insurers.length > MAX_INSURERS) throw invalid("Lista de ARS inválida.");
      const list = b.insurers.map((x) => text(x, 80));
      if (list.some((x) => !x)) throw invalid("Nombre de ARS inválido.");
      data.insurers = [...new Set(list as string[])];
    }
    const c = req.inst!;
    const i = await instDb().instInstitution.update({ where: { id: c.institution.id }, data: data as never });
    await instAudit(req, instChainKey(i.id), c.snapshot, "inst.public_profile_updated", { object: i.id, after: { fields: Object.keys(data) } });
    res.json({ ok: true, fields: Object.keys(data) });
  }));
  /** Sets a site's map location. */
  r.patch("/sedes/:id/ubicacion", requireInst(), wrap(async (req, res) => {
    await requireInstPerm(req, "inst.profile.edit");
    const s = await instDb().instSite.findFirst({ where: { id: req.params.id, institutionId: req.inst!.institution.id } });
    if (!s) throw notFound();
    const { lat, lng } = req.body ?? {};
    const clear = lat === null && lng === null;
    // República Dominicana aproximada (con margen): evita coordenadas absurdas.
    if (!clear && !(typeof lat === "number" && typeof lng === "number" && lat >= 17 && lat <= 20.5 && lng >= -72.5 && lng <= -68)) throw invalid("Coordenadas fuera de República Dominicana.");
    await instDb().instSite.update({ where: { id: s.id }, data: { lat: clear ? null : lat, lng: clear ? null : lng } });
    await instAudit(req, instChainKey(s.institutionId), req.inst!.snapshot, "inst.site_location_updated", { object: s.id });
    res.json({ ok: true });
  }));
  /** Public institution search. */
  r.get("/publico/buscar", wrap(async (req, res) => {
    const q = norm(String(req.query.q ?? "")), city = norm(String(req.query.ciudad ?? "")), ars = norm(String(req.query.ars ?? ""));
    const service = String(req.query.servicio ?? ""), kind = String(req.query.tipo ?? "");
    if (service && !(INST_SERVICES as readonly string[]).includes(service)) throw invalid("Servicio inválido.");
    if (kind && !["clinica", "hospital"].includes(kind)) throw invalid("Tipo inválido.");
    const rows = await instDb().instInstitution.findMany({
      where: { status: "aprobada", ...(service ? { services: { has: service } } : {}), ...(kind ? { kind } : {}) },
      select: { id: true, name: true, kind: true, city: true, services: true, insurers: true, photos: true, sites: { where: { active: true }, select: { city: true } } },
      orderBy: { name: "asc" }, take: 500,
    });
    const hits = rows.filter((i) =>
      (!q || norm(i.name).includes(q)) &&
      (!city || norm(i.city) === city || i.sites.some((s) => norm(s.city) === city)) &&
      (!ars || i.insurers.some((x) => norm(x).includes(ars))),
    ).slice(0, 50).map((i) => ({ id: i.id, name: i.name, kind: i.kind, city: i.city, services: i.services, insurers: i.insurers, photo: i.photos[0] ?? null }));
    res.json({ institutions: hits });
  }));
  /** Public institution page. */
  r.get("/publico/institucion/:id", wrap(async (req, res) => {
    const i = await instDb().instInstitution.findFirst({ where: { id: req.params.id, status: "aprobada" }, include: { sites: { where: { active: true } }, departments: true, affiliations: { where: { status: "activa" }, take: 300 } } });
    if (!i) throw notFound();
    res.json({ institution: publicFull(i) });
  }));
  return r;
}
