/** /dgii/rnc/:id (público, limitado por IP) y /admin/dgii/padron (estado e importación manual). */
import { Router } from "express";
import { rateLimitByIp } from "../services/rateLimit";
import { lookupTaxId, padronStatus, padronStore, syncPadron } from "./padron";

export function dgiiPublicRouter(): Router {
  const r = Router();
  r.get("/rnc/:id", rateLimitByIp({ limit: 30, windowMs: 60_000, name: "dgii-rnc" }), (req, res, next) => {
    lookupTaxId(req.params.id)
      .then((x) => (x ? res.json(x) : res.status(400).json({ error: "Escribe un RNC de 9 dígitos o una cédula de 11 dígitos.", code: "BAD_TAX_ID" })))
      .catch(next);
  });
  return r;
}

export function adminDgiiRouter(): Router {
  const r = Router();
  r.get("/padron", (_req, res, next) => {
    Promise.all([padronStatus(), padronStore().count()]).then(([s, count]) => res.json({ ...s, count })).catch(next);
  });
  r.post("/padron/import", (_req, res, next) => {
    syncPadron().then((s) => res.json(s)).catch(next);
  });
  return r;
}
