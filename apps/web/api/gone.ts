/** 410 Gone for URLs of the old (pre-2025) site, e.g. /Styles/*.php and /Articulo.aspx. */
import type { Req, Res } from "./_lib.js";

/** 410 Gone for removed URLs. */
export default function handler(_req: Req, res: Res) {
  res.statusCode = 410;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=86400");
  res.setHeader("X-Robots-Tag", "noindex");
  res.end('<!doctype html><html lang="es"><meta charset="utf-8"><title>Página eliminada | DoctoresRD</title><h1>Esta página ya no existe</h1><p><a href="https://www.doctoresrd.com/especialidades">Ver especialidades</a> · <a href="https://www.doctoresrd.com/">Inicio</a></p></html>');
}
