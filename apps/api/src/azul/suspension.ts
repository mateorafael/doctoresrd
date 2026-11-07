/**
 * Suscripción AZUL suspendida (doctor): solo lectura. GET/HEAD siguen funcionando (consultar y exportar);
 * crear/editar devuelve 402. Pagos, sesión y cuenta quedan permitidos para poder regularizar.
 */
import type { NextFunction, Request, Response } from "express";
import { extractBearer, verifyToken } from "../middleware/auth";
import { isFreeMode } from "../services/freeMode";
import { azulBillingEnabled } from "./service";
import { azulStore } from "./store";

const ALLOW = [/^\/billing\//, /^\/auth\//, /^\/doctors\/me\/(export|logout|password|delete)/, /^\/client-errors/, /\/export/];

const cache = new Map<string, { status: string; at: number }>();
export function clearSuspensionCache(): void {
  cache.clear();
}

async function statusOf(doctorId: string): Promise<string> {
  const c = cache.get(doctorId);
  if (c && Date.now() - c.at < 30_000) return c.status;
  const s = await azulStore().getSub("doctor", doctorId);
  const status = s?.status ?? "none";
  cache.set(doctorId, { status, at: Date.now() });
  return status;
}

export function azulSuspensionMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method) || !azulBillingEnabled() || isFreeMode() || ALLOW.some((r) => r.test(req.path))) return next();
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
        error: "Tu suscripción está suspendida por falta de pago. Puedes consultar y exportar tu información; para crear o editar, actualiza tu tarjeta en Mi plan.",
        code: "SUBSCRIPTION_SUSPENDED",
      });
    })
    .catch(() => res.status(503).json({
      error: "No pudimos verificar tu suscripción. Intenta de nuevo en unos segundos.",
      code: "SUBSCRIPTION_UNAVAILABLE",
    }));
}
