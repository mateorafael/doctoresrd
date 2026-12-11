/**
 * API client: fetch wrapper (cookies, CSRF, errors) and typed endpoints.
 */
import { isJwt, migrateStoredJwt } from "../auth/cookieSession";
import type { PracticeLocation,
  AdminDoctorRow,
  PlanInterval,
  ApiErrorBody,
  AuthTokenResponse,
  BillingCheckoutResult,
  BillingStatus,
  SubscriptionChangeResult,
  CalendarConnectResult,
  CalendarStatus,
  CancelBookingResult,
  CreateScheduleBlockResult,
  ScheduleBlock,
  ScheduleBlockRequest,
  Booking,
  DoctorProfile,
  DoctorSearchParams,
  DoctorSummary,
  PublicDoctorSummary,
  Review,
  Slot,
  SlotGenerateResult,
  Specialty,
} from "../types";

import { LEGAL_VERSION } from "../utils/legal";
import { reportClientError } from "../utils/clientErrors";
import type { AdminEventsPage, AdminEventsSummary } from "../utils/events";
import type {
  ProblemReport,
  ProblemReportInput,
} from "../utils/problemReports";

/** Problem report as seen by the admin. */
export type AdminProblemReport = ProblemReport & { emailSent: boolean };

/** Admin system health. */
export type SystemHealth = {
  ok: boolean;
  version: string;
  commit: string | null;
  /** sha256 fingerprint of the API source the image was built from. */
  sourceHash?: string | null;
  startedAt?: string;
  uptimeSeconds: number;
  dataMode: "fake" | "database";
  billingMode: "fake" | "stripe" | string;
  stripeWebhookConfigured?: boolean;
  googleCalendar: string;
  googleCalendarMissingEnv?: string[];
  mail: "configured" | "not_configured" | string;
  mailMissingEnv?: string[];
  geocoder: string;
};

/** Admin event log filters. */
export type AdminEventsParams = {
  level?: string;
  type?: string;
  doctorId?: string;
  q?: string;
  /** YYYY-MM-DD (Dominican calendar day). */
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
};

// `?.` so node:test (no Vite) can import this module; Vite still inlines the value.
const API_URL = import.meta.env?.VITE_API_URL ?? "http://localhost:3001";

/** Pull code/message/requestId out of old (`error: string`) and new (`error: {…}`) bodies. */
export function parseApiErrorBody(
  status: number,
  body: ApiErrorBody | null | undefined,
  headerRequestId?: string | null
): { message: string; code?: string; requestId?: string } {
  const b = body ?? {};
  const obj = b.error && typeof b.error === "object" ? b.error : null;
  const message =
    (obj?.message ?? (typeof b.error === "string" ? b.error : undefined)) || `Request failed (${status})`;
  const code = obj?.code ?? b.code;
  const requestId = obj?.requestId ?? b.requestId ?? headerRequestId ?? undefined;
  return { message, code: code ?? undefined, requestId: requestId ?? undefined };
}

/**
 * User-facing text for an error: server errors (5xx / network) get the request id
 * appended so Rafael can find it in /admin → Registro.
 */
export function withRequestId(message: string, status: number, requestId?: string): string {
  if (!requestId || status < 500 || message.includes(requestId)) return message;
  return `${message} (código: ${requestId})`;
}

/** API error with status and code. */
export class ApiError extends Error {
  status: number;
  code?: string;
  index?: number;
  /** Offending field name (e.g. "websiteUrl" for INVALID_URL). */
  field?: string;
  /** Server request id (X-Request-Id), for support / Registro. */
  requestId?: string;

  constructor(status: number, body: ApiErrorBody, headerRequestId?: string | null) {
    const parsed = parseApiErrorBody(status, body, headerRequestId);
    super(withRequestId(parsed.message, status, parsed.requestId));
    this.name = "ApiError";
    this.status = status;
    this.code = parsed.code;
    this.requestId = parsed.requestId;
    this.index = typeof body.index === "number" ? body.index : undefined;
    this.field = typeof body.field === "string" ? body.field : undefined;
  }
}

/** Sends a request with credentials and CSRF header; throws ApiError on failure. */
export async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(options.headers as Record<string, string> | undefined),
  };
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  // Session JWT travels in the httpOnly cookie; a real JWT (old session / tests) still goes as Bearer.
  if (isJwt(token)) {
    headers.Authorization = `Bearer ${token}`;
  }
  headers["X-DRD-CSRF"] = "1";

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { ...options, headers, credentials: "include" });
  } catch {
    throw new ApiError(0, {
      error: {
        code: "NETWORK_ERROR",
        message: "No pudimos conectar con el servidor. Revisa tu conexión e intenta de nuevo.",
      },
      code: "NETWORK_ERROR",
    });
  }

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (!res.ok) {
    const err = new ApiError(res.status, (data as ApiErrorBody) ?? {}, res.headers.get("X-Request-Id"));
    if (res.status >= 500) {
      reportClientError({
        kind: "api",
        message: `${options.method ?? "GET"} ${path.split("?")[0]} → ${res.status} ${err.code ?? ""}`.trim(),
        apiPath: path,
        status: res.status,
        requestId: err.requestId,
      });
    }
    throw err;
  }
  if (isJwt(token)) migrateStoredJwt(token);
  return data as T;
}

/** Query string from defined params. */
function qs(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    // Keep numeric 0 (radiusKm=0 / Sin límite); only skip empty/absent values.
    if (v === undefined || v === null || v === "") continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

/** Typed API endpoints. */
export const api = {
  baseUrl: API_URL,

  getSpecialties: () => request<Specialty[]>("/specialties"),

  searchDoctors: (params: DoctorSearchParams) =>
    request<PublicDoctorSummary[]>(
      `/doctors${qs({
        q: params.q ?? params.name,
        specialty: params.specialty,
        subspecialty: params.subspecialty,
        gender: params.gender,
        language: params.language,
        lat: params.lat,
        lng: params.lng,
        radiusKm: params.radiusKm,
      })}`
    ),

  /**
   * Public profile. Pass the doctor's own token (or an admin token) to still see an
   * inactive profile (no active plan): the API then returns it with `inactive: true`.
   */
  getDoctor: (id: string, token?: string | null) =>
    request<DoctorProfile>(`/doctors/${id}`, {}, token),

  getSlots: (
    doctorId: string,
    params?: { locationId?: string; from?: string; to?: string }
  ) =>
    request<Slot[]>(
      `/doctors/${doctorId}/slots${qs({
        locationId: params?.locationId,
        from: params?.from,
        to: params?.to,
      })}`
    ),

  getReviews: (doctorId: string, token?: string | null) =>
    request<Review[]>(`/doctors/${doctorId}/reviews`, {}, token),

  createBooking: (body: {
    doctorId: string;
    slotId: string;
    patientName: string;
    phone: string;
    email: string;
    cedula: string;
    cedulaIsGuardian?: boolean;
  }, patientToken?: string | null) =>
    request<Booking>(
      "/bookings",
      {
        method: "POST",
        body: JSON.stringify(body),
      },
      // A logged-in patient's booking shows up in "Mis citas".
      patientToken ?? undefined
    ),

  createReview: (body: {
    doctorId: string;
    comment: string;
    bookingId?: string;
    tags?: string[];
    /** @deprecated unused in UI */
    stars?: number;
  }, doctorToken?: string | null) =>
    request<Review>(
      "/reviews",
      {
        method: "POST",
        body: JSON.stringify(body),
      },
      // A logged-in doctor's token lets the API refuse doctor reviews (DOCTOR_CANNOT_REVIEW).
      doctorToken
    ),

  doctorLogin: (email: string, password: string) =>
    request<AuthTokenResponse>("/auth/doctor/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  doctorRegister: (email: string, password: string, name: string, plan?: "monthly" | "annual") =>
    request<AuthTokenResponse>("/auth/doctor/register", {
      method: "POST",
      // The form only submits with the terms checkbox ticked (required).
      body: JSON.stringify({ email, password, name, acceptTerms: true, termsVersion: LEGAL_VERSION, ...(plan ? { plan } : {}) }),
    }),

  /** Complete an admin-generated reset link (/doctor?resetToken=…). */
  doctorPasswordReset: (resetToken: string, password: string) =>
    request<{ ok: true }>("/auth/doctor/password-reset", {
      method: "POST",
      body: JSON.stringify({ token: resetToken, password }),
    }),

  getBillingStatus: (token: string) =>
    request<BillingStatus>("/billing/status", {}, token),

  /**
   * Buy the DoctoresRD plan (item 20): monthly RD$500 or yearly RD$5,400. Includes the
   * exequátur verification, so the exequátur number goes along (required unless the
   * verification is already pending/verified).
   */
  subscribe: (
    token: string,
    body: { plan: PlanInterval; exequaturNumber?: string; specialtyId?: string }
  ) =>
    request<BillingCheckoutResult>(
      "/billing/subscribe",
      { method: "POST", body: JSON.stringify(body) },
      token
    ),

  /** Cancel at period end (stays active until the paid period ends). */
  cancelSubscription: (token: string) =>
    request<SubscriptionChangeResult>(
      "/billing/subscription/cancel",
      { method: "POST", body: JSON.stringify({}) },
      token
    ),

  /** Undo a cancel before the paid period ends. */
  reactivateSubscription: (token: string) =>
    request<SubscriptionChangeResult>(
      "/billing/subscription/reactivate",
      { method: "POST", body: JSON.stringify({}) },
      token
    ),

  buyBoost: (token: string) =>
    request<BillingCheckoutResult>(
      "/billing/boost",
      { method: "POST", body: JSON.stringify({}) },
      token
    ),

  getMyProfile: (token: string) =>
    request<DoctorProfile>("/doctors/me", {}, token),

  updateMyProfile: (
    updates: Record<string, unknown>,
    token: string
  ) =>
    request<DoctorProfile>(
      "/doctors/me/profile",
      { method: "POST", body: JSON.stringify(updates) },
      token
    ),

  getMyBookings: (token: string) =>
    request<Booking[]>("/doctors/me/bookings", {}, token),

  cancelMyBooking: (bookingId: string, reason: string, token: string) =>
    request<CancelBookingResult>(
      `/doctors/me/bookings/${encodeURIComponent(bookingId)}/cancel`,
      { method: "POST", body: JSON.stringify({ reason }) },
      token
    ),

  /** Inline calendar: the doctor books a patient into one of their open slots. */
  createMyBooking: (
    body: { slotId: string; patientName: string; phone: string; cedula: string; email?: string },
    token: string
  ) =>
    request<Booking>("/doctors/me/bookings", { method: "POST", body: JSON.stringify(body) }, token),

  updateMyBooking: (
    bookingId: string,
    body: { patientName?: string; phone?: string; email?: string; cedula?: string },
    token: string
  ) =>
    request<Booking>(
      `/doctors/me/bookings/${encodeURIComponent(bookingId)}`,
      { method: "PATCH", body: JSON.stringify(body) },
      token
    ),

  rescheduleMyBooking: (bookingId: string, slotId: string, token: string) =>
    request<Booking>(
      `/doctors/me/bookings/${encodeURIComponent(bookingId)}/reschedule`,
      { method: "POST", body: JSON.stringify({ slotId }) },
      token
    ),

  /** Pending → confirmed; a past confirmed booking → completed (attended). */
  confirmMyBooking: (bookingId: string, token: string) =>
    request<Booking>(
      `/doctors/me/bookings/${encodeURIComponent(bookingId)}/confirm`,
      { method: "POST", body: "{}" },
      token
    ),

  noShowMyBooking: (bookingId: string, token: string) =>
    request<Booking>(`/doctors/me/bookings/${encodeURIComponent(bookingId)}/no-show`, { method: "POST", body: "{}" }, token),

  getMyBlocks: (token: string) =>
    request<ScheduleBlock[]>("/doctors/me/blocks", {}, token),

  /** Validate a block and list upcoming bookings inside it (nothing is saved). */
  previewBlock: (body: ScheduleBlockRequest, token: string) =>
    request<{ conflicts: Booking[] }>(
      "/doctors/me/blocks/preview",
      { method: "POST", body: JSON.stringify(body) },
      token
    ),

  createBlock: (
    body: ScheduleBlockRequest & {
      acknowledgeConflicts?: boolean;
      cancelBookingIds?: string[];
      cancellationReason?: string;
    },
    token: string
  ) =>
    request<CreateScheduleBlockResult>(
      "/doctors/me/blocks",
      { method: "POST", body: JSON.stringify(body) },
      token
    ),

  deleteBlock: (blockId: string, token: string) =>
    request<{ ok: boolean; id: string }>(
      `/doctors/me/blocks/${encodeURIComponent(blockId)}`,
      { method: "DELETE" },
      token
    ),

  getPendingReviews: (token: string) =>
    request<Review[]>("/doctors/me/reviews/pending", {}, token),

  acceptReview: (reviewId: string, token: string) =>
    request<Review>(
      `/doctors/me/reviews/${reviewId}/accept`,
      { method: "POST", body: JSON.stringify({}) },
      token
    ),

  declineReview: (reviewId: string, token: string) =>
    request<Review>(
      `/doctors/me/reviews/${reviewId}/decline`,
      { method: "POST", body: JSON.stringify({}) },
      token
    ),

  uploadMyPhoto: (
    token: string,
    payload: { mimeType: string; dataBase64: string; filename?: string }
  ) =>
    request<{ photoUrl: string }>(
      "/doctors/me/photo",
      { method: "POST", body: JSON.stringify(payload) },
      token
    ),


  uploadMyCover: (
    token: string,
    payload: { mimeType: string; dataBase64: string; filename?: string }
  ) =>
    request<{ coverUrl: string }>(
      "/doctors/me/cover",
      { method: "POST", body: JSON.stringify(payload) },
      token
    ),

  /** (Re)send the exequátur for review — free, included in the active plan. */
  resubmitVerification: (
    token: string,
    body: { exequaturNumber: string; specialtyId: string }
  ) =>
    request<{
      verificationStatus: string;
      exequaturNumber: string | null;
      exequaturSpecialtyId: string | null;
      message: string;
    }>(
      "/billing/verification",
      { method: "POST", body: JSON.stringify(body) },
      token
    ),

  adminLogin: (username: string, password: string) =>
    request<AuthTokenResponse>("/auth/admin/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),

  listAdminDoctors: (token: string) =>
    request<AdminDoctorRow[]>("/admin/doctors", {}, token),

  getAdminDoctor: (token: string, doctorId: string) =>
    request<AdminDoctorRow>(`/admin/doctors/${doctorId}`, {}, token),

  adminUpdateDoctor: (
    token: string,
    doctorId: string,
    body: { active?: boolean; email?: string; hidden?: boolean }
  ) =>
    request<DoctorSummary>(
      `/admin/doctors/${doctorId}`,
      { method: "PATCH", body: JSON.stringify(body) },
      token
    ),

  adminPasswordReset: (token: string, doctorId: string) =>
    request<{
      ok: boolean;
      /** true → the link was emailed to the user (emailTo is masked). */
      emailed?: boolean;
      emailTo?: string;
      reason?: string;
      expiresAt?: string;
    }>(
      `/admin/doctors/${doctorId}/password-reset`,
      { method: "POST", body: JSON.stringify({}) },
      token
    ),

  listVerifications: (token: string, status: "queue" | "pending" | "all" = "queue") =>
    request<Array<DoctorSummary & { missingExequatur?: boolean }>>(
      `/admin/verifications?status=${status}`,
      {},
      token
    ),

  resolveVerification: (
    token: string,
    doctorId: string,
    action: "approve" | "reject",
    note?: string
  ) =>
    request<DoctorSummary>(
      `/admin/verifications/${doctorId}`,
      { method: "PATCH", body: JSON.stringify(note ? { action, note } : { action }) },
      token
    ),


  getCalendarStatus: (token: string) =>
    request<CalendarStatus>("/doctors/me/calendar", {}, token),

  connectCalendar: (token: string) =>
    request<CalendarConnectResult>(
      "/doctors/me/calendar/connect",
      {},
      token
    ),

  disconnectCalendar: (token: string) =>
    request<CalendarStatus>(
      "/doctors/me/calendar",
      { method: "DELETE" },
      token
    ),

  generateSlots: (
    token: string,
    body?: { days?: number; locationId?: string; from?: string; to?: string }
  ) =>
    request<SlotGenerateResult>(
      "/doctors/me/slots/generate",
      { method: "POST", body: JSON.stringify(body ?? { days: 14 }) },
      token
    ),

  getMySlots: (
    token: string,
    params?: { locationId?: string; from?: string; to?: string }
  ) =>
    request<Slot[]>(
      `/doctors/me/slots${qs({
        locationId: params?.locationId,
        from: params?.from,
        to: params?.to,
      })}`,
      {},
      token
    ),

  saveWeekAvailability: (
    token: string,
    body: { locationId: string; weekStart: string; enabledStarts: string[] }
  ) =>
    request<{
      ok: boolean;
      created: number;
      deleted: number;
      keptBooked: number;
      skippedBlocked?: number;
      openCount: number;
      slots: Slot[];
    }>("/doctors/me/availability", {
      method: "PUT",
      body: JSON.stringify(body),
    }, token),

  getMyLocations: (token: string) =>
    request<PracticeLocation[]>("/doctors/me/locations", {}, token),

  createMyLocation: (
    body: {
      name: string;
      address: string;
      city?: string;
      phone?: string | null;
      /** null/omitted = no map location yet (not in distance search). */
      lat?: number | null;
      lng?: number | null;
    },
    token: string
  ) =>
    request<PracticeLocation>(
      "/doctors/me/locations",
      { method: "POST", body: JSON.stringify(body) },
      token
    ),

  updateMyLocation: (
    id: string,
    body: Partial<{
      name: string;
      address: string;
      city?: string;
      phone?: string | null;
      /** null clears the map location. */
      lat?: number | null;
      lng?: number | null;
    }>,
    token: string
  ) =>
    request<PracticeLocation>(
      `/doctors/me/locations/${id}`,
      { method: "PUT", body: JSON.stringify(body) },
      token
    ),

  /** Address → up to 5 map matches (doctors only; OpenStreetMap by default). */
  geocode: (q: string, token: string) =>
    request<{ results: { label: string; lat: number; lng: number }[]; cached: boolean; provider: string }>(
      `/geocode${qs({ q })}`,
      {},
      token
    ),

  deleteMyLocation: (id: string, token: string) =>
    request<{ ok: boolean; id: string }>(
      `/doctors/me/locations/${id}`,
      { method: "DELETE" },
      token
    ),

  /** "Reportar problema": public; token (doctor/admin) optional to tag the user. */
  submitProblemReport: (
    body: ProblemReportInput & { website?: string },
    token?: string | null
  ) =>
    request<{ ok: boolean; id?: string; message: string }>(
      "/reports",
      { method: "POST", body: JSON.stringify(body) },
      token
    ),

  listAdminReports: (token: string) =>
    request<AdminProblemReport[]>("/admin/reports", {}, token),

  setAdminReportResolved: (token: string, id: string, resolved: boolean) =>
    request<AdminProblemReport>(
      `/admin/reports/${id}`,
      { method: "PATCH", body: JSON.stringify({ resolved }) },
      token
    ),

  /** Public /health: version, uptime, data mode, integration status (names only). */
  getHealth: () => request<SystemHealth>("/health"),

  /** Registro (admin): newest first, filters + pagination. */
  listAdminEvents: (token: string, params: AdminEventsParams = {}) =>
    request<AdminEventsPage>(
      `/admin/events${qs({
        level: params.level,
        type: params.type,
        doctorId: params.doctorId,
        q: params.q,
        from: params.from,
        to: params.to,
        page: params.page,
        pageSize: params.pageSize,
      })}`,
      {},
      token
    ),

  getAdminEventsSummary: (token: string) =>
    request<AdminEventsSummary>("/admin/events/summary", {}, token),

  /** Registro: mark events as read by this admin; returns the updated summary (badge). */
  markAdminEventsRead: (token: string, ids: string[]) =>
    request<AdminEventsSummary>("/admin/events/read", { method: "POST", body: JSON.stringify({ ids }) }, token),
};

/**
 * Authenticated binary download (EMR PDFs / attachments): the bytes and the file
 * name from Content-Disposition. Errors are thrown as ApiError like `request`.
 */
export async function requestBlob(path: string, token: string): Promise<{ blob: Blob; fileName: string | null }> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      headers: isJwt(token) ? { Authorization: `Bearer ${token}` } : {},
      credentials: "include",
    });
  } catch {
    throw new ApiError(0, {
      error: { code: "NETWORK_ERROR", message: "No pudimos conectar con el servidor. Revisa tu conexión e intenta de nuevo." },
      code: "NETWORK_ERROR",
    });
  }
  if (!res.ok) {
    const text = await res.text();
    let data: unknown = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: text };
    }
    throw new ApiError(res.status, data as ApiErrorBody, res.headers.get("X-Request-Id"));
  }
  const cd = res.headers.get("Content-Disposition") ?? "";
  const m = /filename="([^"]+)"/.exec(cd);
  return { blob: await res.blob(), fileName: m ? m[1]! : null };
}
