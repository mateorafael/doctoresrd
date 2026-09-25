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
  Review,
  Slot,
  SlotGenerateResult,
  Specialty,
} from "../types";

import type {
  ProblemReport,
  ProblemReportInput,
} from "../utils/problemReports";

export type AdminProblemReport = ProblemReport & { emailSent: boolean };

// `?.` so node:test (no Vite) can import this module; Vite still inlines the value.
const API_URL = import.meta.env?.VITE_API_URL ?? "http://localhost:3001";

export class ApiError extends Error {
  status: number;
  code?: string;
  index?: number;
  /** Offending field name (e.g. "websiteUrl" for INVALID_URL). */
  field?: string;

  constructor(status: number, body: ApiErrorBody) {
    super(body.error ?? `Request failed (${status})`);
    this.name = "ApiError";
    this.status = status;
    this.code = body.code;
    this.index = typeof body.index === "number" ? body.index : undefined;
    this.field = typeof body.field === "string" ? body.field : undefined;
  }
}

async function request<T>(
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
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { ...options, headers });
  } catch {
    throw new ApiError(0, {
      error: "Network error — is the API running?",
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
    throw new ApiError(res.status, (data as ApiErrorBody) ?? {});
  }
  return data as T;
}

function qs(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    // Keep numeric 0 (radiusMiles=0 / Sin límite); only skip empty/absent values.
    if (v === undefined || v === null || v === "") continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

export const api = {
  baseUrl: API_URL,

  getSpecialties: () => request<Specialty[]>("/specialties"),

  searchDoctors: (params: DoctorSearchParams) =>
    request<DoctorSummary[]>(
      `/doctors${qs({
        q: params.q ?? params.name,
        specialty: params.specialty,
        subspecialty: params.subspecialty,
        gender: params.gender,
        language: params.language,
        lat: params.lat,
        lng: params.lng,
        radiusMiles: params.radiusMiles,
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
  }) =>
    request<Booking>("/bookings", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  createReview: (body: {
    doctorId: string;
    comment: string;
    patientDisplayName: string;
    bookingId?: string;
    tags?: string[];
    /** @deprecated unused in UI */
    stars?: number;
  }) =>
    request<Review>("/reviews", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  doctorLogin: (email: string, password: string) =>
    request<AuthTokenResponse>("/auth/doctor/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  doctorRegister: (email: string, password: string, name: string) =>
    request<AuthTokenResponse>("/auth/doctor/register", {
      method: "POST",
      body: JSON.stringify({ email, password, name }),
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
    body: { active?: boolean; email?: string }
  ) =>
    request<DoctorSummary>(
      `/admin/doctors/${doctorId}`,
      { method: "PATCH", body: JSON.stringify(body) },
      token
    ),

  adminPasswordReset: (token: string, doctorId: string) =>
    request<{
      ok: boolean;
      mode: string;
      resetUrl: string;
      expiresAt: string;
      message: string;
    }>(
      `/admin/doctors/${doctorId}/password-reset`,
      { method: "POST", body: JSON.stringify({}) },
      token
    ),

  listVerifications: (token: string, status: "pending" | "all" = "pending") =>
    request<DoctorSummary[]>(
      `/admin/verifications?status=${status}`,
      {},
      token
    ),

  resolveVerification: (
    token: string,
    doctorId: string,
    action: "approve" | "reject"
  ) =>
    request<DoctorSummary>(
      `/admin/verifications/${doctorId}`,
      { method: "PATCH", body: JSON.stringify({ action }) },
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
};
