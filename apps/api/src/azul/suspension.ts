/**
 * Suscripción suspendida (doctor; AZUL o HandyPay, misma tabla): solo lectura. GET/HEAD siguen funcionando (consultar y exportar);
 * crear/editar devuelve 402. Pagos, sesión y cuenta quedan permitidos para poder regularizar.
 */
import type { NextFunction, Request, Response } from "express";
import { extractBearer, verifyToken } from "../middleware/auth";
import { isFreeMode } from "../services/freeMode";
import { billingProvider } from "../services/billingProvider";
import { azulStore } from "./store";
import { suspensionCache as cache } from "./statusCache";
export { clearSuspensionCache } from "./statusCache";

const ALLOW = [/^\/billing\//, /^\/auth\//, /^\/doctors\/me\/(export|logout|password|delete)/, /^\/client-errors/, /\/export/];

/** Subscription status of a doctor (cached briefly). */
async function statusOf(doctorId: string): Promise<string> {
  const c = cache.get(doctorId);
  if (c && Date.now() - c.at < 30_000) return c.status;
  const s = await azulStore().getSub("doctor", doctorId);
  const status = s?.status ?? "none";
  cache.set(doctorId, { status, at: Date.now() });
  return status;
}

/** Blocks paid features for a suspended doctor (answers 402). */
export function azulSuspensionMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method) || !billingProvider() || isFreeMode() || ALLOW.some((r) => r.test(req.path))) return next();
  const token = extractBearer(req);
  if (!token) return next();
  let doctorId: string | null = null;
  try {
    const p = verifyToken(token);
    if (p.role === "doctor") doctorId = p.sub;
  } catch {
    return next();
  }
  if (!doctorId) return next();
  statusOf(doctorId)
    .then((st) => {
      if (st !== "suspended") return next();
      res.status(402).json({
        error: "Tu suscripción está suspendida por falta de pago. Puedes consultar y exportar tu información; para crear o editar, regulariza tu pago en Mi plan.",
        code: "SUBSCRIPTION_SUSPENDED",
      });
    })
    .catch(() => res.status(503).json({
      error: "No pudimos verificar tu suscripción. Intenta de nuevo en unos segundos.",
      code: "SUBSCRIPTION_UNAVAILABLE",
    }));
}
