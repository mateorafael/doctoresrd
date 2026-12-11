/**
 * One error shape for every API error:
 *
 *   { error: { code, message, requestId }, code }
 *
 * - `message` is Spanish and user-friendly (English/internal messages from older
 *   routes are replaced by a Spanish text for their code or HTTP status).
 * - `requestId` matches the X-Request-Id response header and the logs, so an
 *   admin can search it in /admin → Registro and developers in Railway logs.
 * - Top-level `code` (and any extra fields like `field`, `index`, `conflicts`)
 *   are kept for older clients.
 *
 * Routes keep calling res.status(4xx).json({ error: "…", code }); the
 * errorShapeMiddleware rewrites the body. Unexpected errors reach errorHandler,
 * which logs the full stack and answers with a generic Spanish message.
 */
import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from "express";
import { recordEvent } from "./events";
import { logger } from "./logger";
import { redactText } from "./redact";
import { getRequestId } from "./requestContext";

type ApiErrorPayload = {
  error: { code: string; message: string; requestId: string | null; detail?: string };
  code: string;
  [extra: string]: unknown;
};

/** Throw from a route/service to answer with a specific status/code/message. */
class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = "AppError";
  }
}

/** Spanish messages for codes whose route messages are English / technical. */
const SPANISH_MESSAGES: Record<string, string> = {
  UNAUTHORIZED: "Tu sesión expiró o no es válida. Inicia sesión de nuevo.",
  FORBIDDEN: "No tienes permiso para hacer esto.",
  NOT_FOUND: "No encontramos lo que buscas.",
  ROUTE_NOT_FOUND: "No encontramos lo que buscas.",
  DOCTOR_NOT_FOUND: "No encontramos a este médico.",
  REPORT_NOT_FOUND: "No encontramos este reporte.",
  BOOKING_NOT_FOUND: "No encontramos esta cita.",
  SLOT_NOT_FOUND: "Este horario ya no existe. Elige otro horario.",
  SLOT_ALREADY_BOOKED: "Alguien acaba de reservar este horario. Elige otro horario.",
  SLOT_NOT_OPEN: "Este horario no está disponible. Elige otro horario.",
  INVALID_CEDULA: "Cédula inválida: debe tener 11 dígitos (000-0000000-0).",
  SLOT_IN_PAST: "Este horario ya pasó. Elige otro horario.",
  MISSING_PATIENT_FIELDS: "Completa tu nombre, teléfono y correo para reservar.",
  MISSING_FIELDS: "Faltan datos obligatorios. Revisa el formulario.",
  INVALID_CREDENTIALS: "Usuario o contraseña incorrectos.",
  EMAIL_TAKEN: "Ese correo ya está registrado.",
  WEAK_PASSWORD: "La contraseña debe tener al menos 8 caracteres.",
  INVALID_EMAIL: "El correo no es válido.",
  NO_CREDENTIALS: "Este médico no tiene usuario para iniciar sesión.",
  SEED_DOCTOR: "Los médicos de demostración no se pueden borrar.",
  HAS_BOOKINGS: "Este médico tiene citas activas o pasadas; desactívalo en vez de borrarlo.",
  INVALID_ACTION: "Acción no válida.",
  INVALID_RESOLVED: "Valor no válido.",
  INVALID_SPECIALTY: "La especialidad no es válida.",
  INVALID_PLAN: "El plan no es válido.",
  STRIPE_NOT_CONFIGURED: "Los pagos no están disponibles en este momento. Intenta más tarde.",
  STRIPE_ERROR: "No pudimos comunicarnos con el procesador de pagos. Intenta de nuevo en unos minutos.",
  BILLING_ERROR: "No pudimos procesar el pago. Intenta de nuevo en unos minutos.",
  VERIFY_ERROR: "No pudimos enviar la verificación. Intenta de nuevo.",
  WEBHOOK_SIGNATURE_INVALID: "Firma del webhook no válida.",
  WEBHOOK_ERROR: "No pudimos procesar el webhook.",
  GOOGLE_NOT_CONFIGURED: "Google Calendar no está configurado todavía.",
  TOKEN_EXCHANGE_FAILED: "No pudimos conectar Google Calendar. Intenta de nuevo.",
  TOKEN_REFRESH_FAILED: "La conexión con Google Calendar expiró. Conéctalo de nuevo.",
  CREATE_EVENT_FAILED: "No pudimos crear el evento en Google Calendar.",
  DELETE_EVENT_FAILED: "No pudimos borrar el evento de Google Calendar.",
  CANCEL_ERROR: "No pudimos cancelar la cita. Intenta de nuevo.",
  RATE_LIMITED: "Demasiados intentos seguidos. Espera un momento e intenta de nuevo.",
  INVALID_JSON: "La solicitud no tiene un formato válido.",
  PAYLOAD_TOO_LARGE: "Los datos enviados son demasiado grandes.",
  INTERNAL_ERROR: "Algo salió mal en el servidor.",
};

const STATUS_MESSAGES: Record<number, string> = {
  400: "La solicitud no es válida. Revisa los datos e intenta de nuevo.",
  401: SPANISH_MESSAGES.UNAUTHORIZED,
  403: SPANISH_MESSAGES.FORBIDDEN,
  404: SPANISH_MESSAGES.NOT_FOUND,
  409: "Esta acción no se puede completar con el estado actual.",
  410: "Esta función ya no está disponible.",
  413: SPANISH_MESSAGES.PAYLOAD_TOO_LARGE,
  429: SPANISH_MESSAGES.RATE_LIMITED,
};

const SPANISH_HINT =
  /[áéíóúñ¿¡]|\b(de|la|el|los|las|una?|tu|su|que|para|con|por|ya|esta|este|escribe|debes|intenta|solo|se|horario|cita|médico|correo)\b/i;
const ENGLISH_HINT =
  /\b(not|for|the|with|and|of|this|that|was|should|could|route|found|required|invalid|missing|failed|already|must|token|cannot|can't|isn't|too|expired|registered|in use|has|error|unauthorized|forbidden|configured|request)\b/i;

/** True when a message is plainly English/technical (and has no Spanish in it). */
export function looksEnglish(message: string): boolean {
  if (!message) return true;
  if (message.includes(" / ")) return false; // bilingual "Español / English"
  return ENGLISH_HINT.test(message) && !SPANISH_HINT.test(message);
}

/** Generic 500 message with the request id for support. */
function genericServerMessage(requestId: string | null): string {
  return requestId
    ? `Algo salió mal en el servidor. Intenta de nuevo; si sigue pasando, comparte este código con soporte: ${requestId}`
    : "Algo salió mal en el servidor. Intenta de nuevo en unos minutos.";
}

/** Pick the Spanish, user-facing message for an error response. */
export function spanishMessage(status: number, code: string, original: string, requestId: string | null): string {
  if (status >= 500) {
    const known = SPANISH_MESSAGES[code];
    // Keep specific, already-Spanish 5xx messages (e.g. geocoder unavailable).
    if (original && !looksEnglish(original) && !known) return original;
    return known
      ? `${known}${requestId ? ` (código: ${requestId})` : ""}`
      : genericServerMessage(requestId);
  }
  if (original && !looksEnglish(original)) return original;
  return SPANISH_MESSAGES[code] ?? STATUS_MESSAGES[status] ?? STATUS_MESSAGES[400];
}

/** Default error code for a status. */
function defaultCode(status: number): string {
  if (status === 401) return "UNAUTHORIZED";
  if (status === 403) return "FORBIDDEN";
  if (status === 404) return "NOT_FOUND";
  if (status === 429) return "RATE_LIMITED";
  if (status >= 500) return "INTERNAL_ERROR";
  return "BAD_REQUEST";
}

/** Build the standard error body. */
function buildErrorBody(
  status: number,
  input: { code?: string; message?: string; extra?: Record<string, unknown> },
  requestId: string | null = getRequestId() ?? null
): ApiErrorPayload {
  const code = input.code || defaultCode(status);
  const original = input.message ?? "";
  const message = spanishMessage(status, code, original, requestId);
  const detail = status < 500 && original && original !== message ? redactText(original, 300) : undefined;
  return {
    ...(input.extra ?? {}),
    error: { code, message, requestId, ...(detail ? { detail } : {}) },
    code,
    ...(requestId ? { requestId } : {}),
  };
}

/** Send a standard error from a route. */
export function sendError(
  res: Response,
  status: number,
  code: string,
  message?: string,
  extra?: Record<string, unknown>
): void {
  res.status(status).json(buildErrorBody(status, { code, message, extra }));
}

/**
 * Rewrites legacy `{ error: "text", code }` error bodies (status >= 400) into
 * the standard shape. Also marks the response so the access log knows the code.
 */
export const errorShapeMiddleware: RequestHandler = (_req, res, next) => {
  const originalJson = res.json.bind(res);
  res.json = ((body?: unknown) => {
    if (res.statusCode >= 400 && body && typeof body === "object" && !Array.isArray(body)) {
      const b = body as Record<string, unknown>;
      if (typeof b.error === "string" || b.error === undefined) {
        const { error, code, ...extra } = b;
        const shaped = buildErrorBody(res.statusCode, {
          code: typeof code === "string" ? code : undefined,
          message: typeof error === "string" ? error : undefined,
          extra,
        });
        res.locals.errorCode = shaped.code;
        res.locals.errorOriginalMessage = typeof error === "string" ? error : undefined;
        return originalJson(shaped);
      }
      if (b.error && typeof b.error === "object") {
        const err = b.error as Record<string, unknown>;
        res.locals.errorCode = err.code;
        if (!err.requestId) err.requestId = getRequestId() ?? null;
      }
    }
    return originalJson(body);
  }) as Response["json"];
  next();
};

/** 404 for unknown routes. */
export const notFoundHandler: RequestHandler = (req, res) => {
  sendError(res, 404, "ROUTE_NOT_FOUND", `No route for ${req.method} ${req.path}`);
};

/** Final error handler: body-parser errors, AppError, and anything unexpected. */
export const errorHandler: ErrorRequestHandler = (
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
) => {
  const e = err as { status?: number; statusCode?: number; type?: string; message?: string; stack?: string };
  if (res.headersSent) {
    logger.error({ err }, "error after response was sent");
    return;
  }
  if (err instanceof AppError) {
    sendError(res, err.status, err.code, err.message, err.extra);
    return;
  }
  // body-parser: bad JSON / too large
  if (e?.type === "entity.parse.failed") {
    sendError(res, 400, "INVALID_JSON", "Invalid JSON body");
    return;
  }
  if (e?.type === "entity.too.large") {
    sendError(res, 413, "PAYLOAD_TOO_LARGE", "Payload too large");
    return;
  }
  const status = e?.status ?? e?.statusCode;
  if (typeof status === "number" && status >= 400 && status < 500) {
    sendError(res, status, defaultCode(status), e?.message);
    return;
  }

  const requestId = getRequestId() ?? null;
  logger.error({ err, method: req.method, path: req.path }, "unhandled error");
  recordEvent({
    type: "error.unhandled",
    summary: `Error inesperado en ${req.method} ${req.path}`,
    details: {
      method: req.method,
      path: req.path,
      name: err instanceof Error ? err.name : typeof err,
      message: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? (err.stack ?? "").split("\n").slice(0, 8).join("\n") : undefined,
    },
  });
  res.locals.eventRecorded = true;
  res.status(500).json(buildErrorBody(500, { code: "INTERNAL_ERROR" }, requestId));
};
