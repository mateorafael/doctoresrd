/** Fase 2 routes: catálogo de servicios, tarifarios versionados, importador asistido. Writes are owner-only. */
import { Router, type Request } from "express";
import { INSURERS } from "@doctoresrd/shared";
import { requireRoles } from "../middleware/auth";
import { ctx, entityOf, factAudit, invalid, notFound, requireOwner, requirePerm, wrap } from "./context";
import { factDb } from "./db";
import { FACT_PERMS } from "./permissions";
import { normalize, parseMoneyCents } from "./text";
import { analyze, applyImport, createImport, createService, FIELDS, getDraft, KINDS, resolveRow, revertVersion, type Cols, type ImportParams, type RowAction, type Scale } from "./tariffs";

/** "kind:id" of the acting user. */
const by = (req: Request) => { const a = ctx(req).actor; return `${a.kind}:${a.id}`; };
/** True for a known ARS id. */
const isArs = (id: unknown): id is string => typeof id === "string" && INSURERS.some((i) => i.id === id);
/** Trimmed string up to max chars. */
const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
/** Whether the user may read tariffs. */
async function canRead(req: Request) {
  if (ctx(req).isOwner) return;
  await requirePerm(req, FACT_PERMS.confirmar);
}
/** Import options (sheet, header row, column mapping, scale) from the body. */
function params(b: Record<string, unknown>): ImportParams {
  const p: ImportParams = {};
  if (b.sheet !== undefined) p.sheet = b.sheet === null ? null : str(b.sheet, 100);
  const int = (v: unknown) => (v === null ? null : Number.isInteger(v) && (v as number) > 0 && (v as number) <= 5000 ? (v as number) : undefined);
  if (b.headerRow !== undefined) { const v = int(b.headerRow); if (v === undefined) throw invalid("Fila de encabezados no válida."); p.headerRow = v; }
  if (b.endRow !== undefined) { const v = int(b.endRow); if (v === undefined) throw invalid("Fila final no válida."); p.endRow = v; }
  if (b.scale !== undefined) { if (!["auto", "percent", "fraction"].includes(String(b.scale))) throw invalid("Escala de cobertura no válida."); p.scale = b.scale as Scale; }
  if (b.mapping !== undefined && b.mapping !== null) {
    if (typeof b.mapping !== "object") throw invalid("Mapeo no válido.");
    const cols: Cols = {};
    for (const [k, v] of Object.entries(b.mapping as object)) {
      if (!(FIELDS as readonly string[]).includes(k)) throw invalid(`Campo desconocido: ${k}`);
      if (v === null || v === undefined) continue;
      if (!Number.isInteger(v) || (v as number) < 0 || (v as number) >= 60) throw invalid("Columna no válida.");
      cols[k as keyof Cols] = v as number;
    }
    p.cols = cols;
  }
  return p;
}
/** Tariff import as shown to the user. */
const importView = (i: { id: string; arsId: string; plan: string; fileName: string; fileSha256: string; status: string; createdAt: Date; appliedAt: Date | null }) =>
  ({ id: i.id, arsId: i.arsId, plan: i.plan, fileName: i.fileName, fileSha256: i.fileSha256, status: i.status, createdAt: i.createdAt, appliedAt: i.appliedAt });

/** Service catalog and ARS tariff routes. */
export function tariffRoutes(r: Router): void {
  const db = () => factDb();

  // ---- catálogo ----
  r.get("/servicios", wrap(async (req, res) => {
    const e = entityOf(req);
    await canRead(req);
    const q = normalize(str(req.query.q, 100));
    const rows = await db().factService.findMany({ where: { entityId: e.id, ...(q ? { normalized: { contains: q } } : {}), ...(req.query.todos === "1" ? {} : { active: true }) }, orderBy: [{ description: "asc" }], take: 500 });
    res.json({ services: rows });
  }));
  /** Adds a service to the catalog. */
  r.post("/servicios", wrap(async (req, res) => {
    const e = entityOf(req); requireOwner(req);
    const b = req.body ?? {};
    const price = b.particularPrice === undefined || b.particularPrice === null || b.particularPrice === "" ? null : parseMoneyCents(String(b.particularPrice));
    if (b.particularPrice && price === null) throw invalid("Precio particular no válido.");
    const s = await createService(db(), e.id, { code: str(b.code, 40) || null, description: str(b.description, 300), kind: str(b.kind, 20), particularPriceCents: price });
    await factAudit(req, ctx(req), "fact.servicio.creado", { object: `fact_service:${s.id}`, after: { kind: s.kind, particularPriceCents: s.particularPriceCents } });
    res.status(201).json({ service: s });
  }));
  /** Edits a service. */
  r.patch("/servicios/:id", wrap(async (req, res) => {
    const e = entityOf(req); requireOwner(req);
    const s = await db().factService.findFirst({ where: { id: req.params.id, entityId: e.id } });
    if (!s) throw notFound();
    const b = req.body ?? {};
    const data: Record<string, unknown> = {};
    if (b.description !== undefined) { const d = str(b.description, 300); if (!d) throw invalid("La descripción es obligatoria."); data.description = d; data.normalized = normalize(d); }
    if (b.code !== undefined) {
      const code = str(b.code, 40) || null;
      if (code && code !== s.code && (await db().factService.findFirst({ where: { entityId: e.id, code } }))) throw invalid("Ya existe un servicio con ese código.", "DUPLICATE_CODE");
      data.code = code;
    }
    if (b.kind !== undefined) { if (!(KINDS as readonly string[]).includes(b.kind)) throw invalid("Tipo no válido."); data.kind = b.kind; }
    if (b.active !== undefined) data.active = !!b.active;
    if (b.particularPrice !== undefined) {
      const v = b.particularPrice === null || b.particularPrice === "" ? null : parseMoneyCents(String(b.particularPrice));
      if (b.particularPrice && v === null) throw invalid("Precio particular no válido.");
      data.particularPriceCents = v;
    }
    const u = await db().factService.update({ where: { id: s.id }, data });
    await factAudit(req, ctx(req), "fact.servicio.editado", { object: `fact_service:${s.id}`, before: { particularPriceCents: s.particularPriceCents, active: s.active, kind: s.kind }, after: { particularPriceCents: u.particularPriceCents, active: u.active, kind: u.kind } });
    res.json({ service: u });
  }));

  // ---- tarifarios ----
  r.get("/tarifarios", wrap(async (req, res) => {
    const e = entityOf(req); await canRead(req);
    const versions = await db().factTariffVersion.findMany({ where: { entityId: e.id }, orderBy: [{ arsId: "asc" }, { plan: "asc" }, { version: "desc" }], include: { _count: { select: { items: true } } } });
    const imports = await db().factTariffImport.findMany({ where: { entityId: e.id }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, arsId: true, plan: true, fileName: true, fileSha256: true, status: true, createdAt: true, appliedAt: true } });
    res.json({ versions: versions.map(({ _count, ...v }) => ({ ...v, items: _count.items })), imports: imports.map(importView) });
  }));
  /** One tariff version. */
  r.get("/tarifarios/versiones/:id", wrap(async (req, res) => {
    const e = entityOf(req); await canRead(req);
    const v = await db().factTariffVersion.findFirst({ where: { id: req.params.id, entityId: e.id }, include: { items: true } });
    if (!v) throw notFound();
    const svc = await db().factService.findMany({ where: { id: { in: v.items.map((i) => i.serviceId) } }, select: { id: true, code: true, description: true } });
    const m = new Map(svc.map((s) => [s.id, s]));
    res.json({ version: { ...v, items: v.items.map((i) => ({ ...i, service: m.get(i.serviceId) ?? null })) } });
  }));
  /** Reverts to a previous tariff version. */
  r.post("/tarifarios/versiones/:id/revertir", wrap(async (req, res) => {
    const e = entityOf(req); requireOwner(req);
    await revertVersion(db(), e.id, req.params.id!, by(req));
    await factAudit(req, ctx(req), "fact.tarifario.revertido", { object: `fact_tariff_version:${req.params.id}` });
    res.json({ ok: true });
  }));

  // ---- importador ----
  r.post("/tarifarios/importar", wrap(async (req, res) => {
    const e = entityOf(req); requireOwner(req);
    const b = req.body ?? {};
    if (!isArs(b.arsId)) throw invalid("Elige una ARS de la lista.", "UNKNOWN_ARS");
    const fileName = str(b.fileName, 200);
    if (!fileName || typeof b.fileBase64 !== "string") throw invalid("Sube un archivo CSV o Excel.");
    const bytes = Buffer.from(b.fileBase64, "base64");
    const imp = await createImport(db(), e.id, by(req), { arsId: b.arsId, plan: str(b.plan, 80), fileName, bytes });
    const a = await analyze(db(), imp);
    await factAudit(req, ctx(req), "fact.tarifario.importacion_creada", { object: `fact_tariff_import:${imp.id}`, after: { arsId: imp.arsId, sha256: imp.fileSha256, bytes: bytes.length, rows: a.summary.total } });
    res.status(201).json({ import: importView(imp), analysis: a });
  }));
  /** One tariff import with its analysis. */
  r.get("/tarifarios/importaciones/:id", wrap(async (req, res) => {
    const e = entityOf(req); await canRead(req);
    const imp = await getDraft(db(), e.id, req.params.id!);
    res.json({ import: importView(imp), analysis: imp.status === "borrador" ? await analyze(db(), imp) : { rows: imp.rows } });
  }));
  /** Downloads the original import file. */
  r.get("/tarifarios/importaciones/:id/archivo", wrap(async (req, res) => {
    const e = entityOf(req); requireOwner(req);
    const imp = await getDraft(db(), e.id, req.params.id!);
    res.setHeader("Content-Type", imp.fileMime);
    res.setHeader("Content-Disposition", `attachment; filename="${imp.fileName.replace(/[^\w.\- ]/g, "_")}"`);
    res.send(Buffer.from(imp.fileBytes));
  }));
  /** Changes import options and re-analyzes. */
  r.patch("/tarifarios/importaciones/:id", wrap(async (req, res) => {
    const e = entityOf(req); requireOwner(req);
    const imp = await getDraft(db(), e.id, req.params.id!);
    if (imp.status !== "borrador") throw invalid("La importación ya no es editable.", "IMPORT_CLOSED");
    res.json({ import: importView(imp), analysis: await analyze(db(), imp, params(req.body ?? {})) });
  }));
  /** Resolves one row (match a service or create one). */
  r.post("/tarifarios/importaciones/:id/filas/:row", wrap(async (req, res) => {
    const e = entityOf(req); requireOwner(req);
    const imp = await getDraft(db(), e.id, req.params.id!);
    const b = req.body ?? {};
    let a: RowAction;
    if (b.action === "emparejar" && typeof b.serviceId === "string") a = { action: "emparejar", serviceId: b.serviceId };
    else if (b.action === "crear") a = { action: "crear", code: str(b.code, 40) || null, description: str(b.description, 300), kind: str(b.kind, 20) };
    else if (b.action === "descartar") a = { action: "descartar" };
    else throw invalid("Acción no válida.");
    const r1 = await resolveRow(db(), imp, Number(req.params.row), a, by(req));
    await factAudit(req, ctx(req), "fact.tarifario.fila_resuelta", { object: `fact_tariff_import:${imp.id}`, after: { row: Number(req.params.row), action: a.action, serviceId: r1.serviceId } });
    const fresh = await getDraft(db(), e.id, imp.id);
    res.json({ import: importView(fresh), analysis: await analyze(db(), fresh) });
  }));
  /** Applies the import as a new tariff version. */
  r.post("/tarifarios/importaciones/:id/aplicar", wrap(async (req, res) => {
    const e = entityOf(req); requireOwner(req);
    const vf = str(req.body?.validFrom, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(vf)) throw invalid("Indica la fecha de vigencia (desde).");
    let imp = await getDraft(db(), e.id, req.params.id!);
    if (imp.status === "borrador") { await analyze(db(), imp); imp = await getDraft(db(), e.id, imp.id); } // re-check before applying
    const out = await applyImport(db(), imp, new Date(`${vf}T00:00:00-04:00`), by(req));
    await factAudit(req, ctx(req), "fact.tarifario.aplicado", { object: `fact_tariff_version:${out.version.id}`, after: { importId: imp.id, arsId: imp.arsId, version: out.version.version, validFrom: vf, items: out.applied, sha256: imp.fileSha256 } });
    res.json({ version: out.version, applied: out.applied });
  }));
  /** Discards the import. */
  r.post("/tarifarios/importaciones/:id/descartar", wrap(async (req, res) => {
    const e = entityOf(req); requireOwner(req);
    const u = await db().factTariffImport.updateMany({ where: { id: req.params.id, entityId: e.id, status: "borrador" }, data: { status: "descartada" } });
    if (u.count !== 1) throw notFound();
    await factAudit(req, ctx(req), "fact.tarifario.importacion_descartada", { object: `fact_tariff_import:${req.params.id}` });
    res.json({ ok: true });
  }));
  /** Column-name synonyms (entity's own). */
  r.get("/sinonimos", wrap(async (req, res) => {
    entityOf(req);
    res.json({ fields: FIELDS, synonyms: await db().factHeaderSynonym.findMany({ orderBy: [{ field: "asc" }, { synonym: "asc" }] }) });
  }));
}

/** /facturacion-admin — platform admin edits header synonyms (global). */
export function factAdminRouter(): Router {
  const r = Router();
  r.use(requireRoles("admin"));
  /** Column-name synonyms (admin, global). */
  r.get("/sinonimos", wrap(async (_req, res) => {
    res.json({ fields: FIELDS, synonyms: await factDb().factHeaderSynonym.findMany({ orderBy: [{ field: "asc" }, { synonym: "asc" }] }) });
  }));
  /** Adds a synonym. */
  r.post("/sinonimos", wrap(async (req, res) => {
    const field = str(req.body?.field, 20), synonym = normalize(str(req.body?.synonym, 60));
    if (!(FIELDS as readonly string[]).includes(field) || !synonym) throw invalid("Campo o sinónimo no válido.");
    const s = await factDb().factHeaderSynonym.upsert({ where: { synonym }, create: { field, synonym }, update: { field } });
    res.status(201).json({ synonym: s });
  }));
  /** Removes a synonym. */
  r.delete("/sinonimos/:id", wrap(async (req, res) => {
    const d = await factDb().factHeaderSynonym.deleteMany({ where: { id: req.params.id } });
    if (!d.count) throw notFound();
    res.json({ ok: true });
  }));
  return r;
}
