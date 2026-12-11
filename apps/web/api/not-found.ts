/** 404 for unknown /especialidades/* slugs (real ones are rewritten to prerendered HTML first). */
import type { Req, Res } from "./_lib.js";

/** 404 page. */
export default function handler(_req: Req, res: Res) {
  res.statusCode = 404;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.setHeader("X-Robots-Tag", "noindex");
  res.end('<!doctype html><html lang="es"><meta charset="utf-8"><title>Página no encontrada | DoctoresRD</title><h1>Página no encontrada</h1><p><a href="https://www.doctoresrd.com/especialidades">Ver especialidades</a> · <a href="https://www.doctoresrd.com/">Inicio</a></p></html>');
}
