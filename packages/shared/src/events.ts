/**
 * Event log ("Registro" in /admin): important business and integration events.
 * Pure module (no imports) so apps/web can import it straight from source.
 */

export const EVENT_LEVELS = ["info", "warn", "error"] as const;
/** Event level. */
export type EventLevel = (typeof EVENT_LEVELS)[number];

/** Event types. */
export const EVENT_TYPES = [
  "booking.created",
  "booking.cancelled",
  "payment.checkout_started",
  "payment.succeeded",
  "payment.failed",
  "webhook.received",
  "webhook.rejected",
  "subscription.status_changed",
  "verification.submitted",
  "boost.purchased",
  "boost.expired",
  "mail.sent",
  "mail.failed",
  "mail.skipped_unconfigured",
  "gcal.sync_ok",
  "gcal.sync_failed",
  "geocode.failed",
  "report.created",
  "auth.login_failed",
  "auth.password_reset",
  "auth.password_reset_requested",
  "auth.account_claimed",
  "auth.account_recovered",
  "auth.claim_locked",
  "admin.action",
  "error.unhandled",
  "client.error",
  "audit.write_failed",
] as const;
/** Event type. */
export type EventType = (typeof EVENT_TYPES)[number];

/** True for an event type. */
export function isEventType(value: unknown): value is EventType {
  return typeof value === "string" && (EVENT_TYPES as readonly string[]).includes(value);
}

/** True for an event level. */
export function isEventLevel(value: unknown): value is EventLevel {
  return typeof value === "string" && (EVENT_LEVELS as readonly string[]).includes(value);
}

/** One row of the Registro. `details` is already redacted server-side. */
export type AppEvent = {
  id: string;
  /** UTC ISO instant; shown in Dominican time. */
  createdAt: string;
  level: EventLevel;
  type: EventType;
  /** Short Spanish summary for Rafael. */
  summary: string;
  doctorId?: string | null;
  requestId?: string | null;
  /** Signed-in user who triggered it (doctor id / admin id), if any. */
  actorId?: string | null;
  actorRole?: string | null;
  details?: Record<string, unknown> | null;
  /**
   * Registro read state for the admin asking: true = counts toward the red badge
   * (error in the last 24 h this admin has not opened yet). Absent = not tracked.
   */
  unread?: boolean;
};

/** Page of admin events. */
export type AdminEventsPage = {
  items: AppEvent[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
};

/** Admin event counters. */
export type AdminEventsSummary = {
  errorsLast24h: number;
  /** Errors in the last 24 h the asking admin has not opened yet (tab badge). */
  unreadErrorsLast24h?: number;
  warningsLast24h: number;
  lastErrorAt: string | null;
  /** "memory" (ring buffer, lost on restart) or "database". */
  storage: "memory" | "database";
  capacity: number | null;
  retentionDays: number | null;
};

/** Human labels for the type filter / row chip. */
export const EVENT_TYPE_LABELS: Record<"es" | "en", Record<EventType, string>> = {
  es: {
    "booking.created": "Cita creada",
    "booking.cancelled": "Cita cancelada",
    "payment.checkout_started": "Pago iniciado",
    "payment.succeeded": "Pago exitoso",
    "payment.failed": "Pago fallido",
    "webhook.received": "Webhook de Stripe recibido",
    "webhook.rejected": "Webhook de Stripe rechazado",
    "subscription.status_changed": "Cambio de suscripción",
    "verification.submitted": "Exequátur enviado a revisión",
    "boost.purchased": "Impulso comprado",
    "boost.expired": "Impulso vencido",
    "mail.sent": "Correo enviado",
    "mail.failed": "Correo falló",
    "mail.skipped_unconfigured": "Correo no enviado (no configurado)",
    "gcal.sync_ok": "Google Calendar sincronizado",
    "gcal.sync_failed": "Google Calendar falló",
    "geocode.failed": "Buscador de direcciones falló",
    "report.created": "Reporte de problema",
    "auth.login_failed": "Inicio de sesión fallido",
    "auth.password_reset": "Contraseña restablecida",
    "auth.password_reset_requested": "Solicitud de restablecer contraseña",
    "auth.account_claimed": "Paciente reclamó su perfil",
    "auth.account_recovered": "Paciente recuperó su cuenta",
    "auth.claim_locked": "Código de recuperación bloqueado",
    "admin.action": "Acción de administrador",
    "error.unhandled": "Error del servidor",
    "client.error": "Error en el navegador",
    "audit.write_failed": "Bitácora: no se pudo registrar un evento",
  },
  en: {
    "booking.created": "Booking created",
    "booking.cancelled": "Booking cancelled",
    "payment.checkout_started": "Checkout started",
    "payment.succeeded": "Payment succeeded",
    "payment.failed": "Payment failed",
    "webhook.received": "Stripe webhook received",
    "webhook.rejected": "Stripe webhook rejected",
    "subscription.status_changed": "Subscription changed",
    "verification.submitted": "Exequátur submitted for review",
    "boost.purchased": "Boost purchased",
    "boost.expired": "Boost expired",
    "mail.sent": "Email sent",
    "mail.failed": "Email failed",
    "mail.skipped_unconfigured": "Email skipped (not configured)",
    "gcal.sync_ok": "Google Calendar synced",
    "gcal.sync_failed": "Google Calendar failed",
    "geocode.failed": "Address search failed",
    "report.created": "Problem report",
    "auth.login_failed": "Failed login",
    "auth.password_reset": "Password reset",
    "auth.password_reset_requested": "Password reset requested",
    "auth.account_claimed": "Patient claimed profile",
    "auth.account_recovered": "Patient recovered account",
    "auth.claim_locked": "Recovery code locked out",
    "admin.action": "Admin action",
    "error.unhandled": "Server error",
    "client.error": "Browser error",
    "audit.write_failed": "Audit log write failed",
  },
};

/** Client error report body (POST /client-errors). No personal data. */
export type ClientErrorReport = {
  kind: "error" | "unhandledrejection" | "api" | "boundary";
  message: string;
  stack?: string;
  /** Page path only (no query string). */
  page?: string;
  /** For kind "api": failing API path, status and the server's request id. */
  apiPath?: string;
  status?: number;
  requestId?: string;
  userAgent?: string;
  release?: string;
};

/** Browser error kinds. */
export const CLIENT_ERROR_KINDS = ["error", "unhandledrejection", "api", "boundary"] as const;
/** Max size of a browser error report. */
export const CLIENT_ERROR_MAX_BYTES = 8 * 1024;
