/** Frontend types mirroring @doctoresrd/shared API shapes. */
import type { EducationEntry } from "./utils/education";

export type { EducationEntry };

/** Doctor gender: only female or male (null = not specified). */
export type Gender = "female" | "male";

/** Specialty. */
export type Specialty = {
  id: string;
  name: string;
  nameEs: string;
  subspecialties: Subspecialty[];
};

/** Subspecialty. */
export type Subspecialty = {
  id: string;
  specialtyId: string;
  name: string;
  nameEs: string;
};

/** Practice location. */
export type PracticeLocation = {
  id: string;
  doctorId: string;
  name: string;
  address: string;
  /** Optional city/sector part of the consultorio address. */
  city?: string;
  lat?: number;
  lng?: number;
  phone?: string;
};

/** Weekly hours. */
export type WeeklyHours = {
  locationId: string;
  dayOfWeek: number;
  openTime: string;
  closeTime: string;
};

/** Doctor in search results. */
export type DoctorSummary = {
  id: string;
  name: string;
  email?: string;
  /** Only female/male; null = not specified. */
  gender: Gender | null;
  specialtyId: string;
  specialtyName: string;
  specialtyNameEs?: string;
  subspecialtyId?: string;
  subspecialtyName?: string;
  subspecialtyNameEs?: string;
  /** Place label from the doctor's consultorio(s); absent without consultorio. */
  locationLabel?: string;
  photoUrl?: string;
  coverUrl?: string;
  websiteUrl?: string;
  publicationsUrl?: string;
  instagramUrl?: string;
  /** Doctor-owned (/doctors/me) or public only when the doctor chose to show it. */
  whatsappNumber?: string;
  whatsappPublic?: boolean;
  ratingsAvg: number;
  ratingsCount: number;
  isBoosted: boolean;
  boostExpiresAt?: string | null;
  scheduleFullness: number;
  active: boolean;
  subscriptionStatus: "none" | "active" | "past_due" | "canceled";
  exequaturNumber?: string;
  exequaturSpecialtyId?: string;
  verificationStatus: "none" | "pending" | "verified" | "rejected";
  licenseVerifiedUntil?: string | null;
};

/**
 * Doctor card from public search. The API strips private fields (email,
 * exequátur request) from public responses; they only come back from
 * authenticated `/doctors/me`, auth responses and admin views.
 */
export type PublicDoctorSummary = Omit<
  DoctorSummary,
  "email" | "exequaturNumber" | "exequaturSpecialtyId"
>;

/** Featured tag. */
export type FeaturedTag = {
  id: string;
  count: number;
};

/** Full doctor profile. */
export type DoctorProfile = DoctorSummary & {
  bio?: string;
  /** Formación: ordered entries. Mirrors @doctoresrd/shared EducationEntry. */
  education: EducationEntry[];
  languages: string[];
  locations: PracticeLocation[];
  hours: WeeklyHours[];
  tagCounts?: FeaturedTag[];
  featuredTags?: FeaturedTag[];
  /** Only when the owner (or admin) views a profile without an active plan (item 20). */
  inactive?: boolean;
};

/** Bookable slot. */
export type Slot = {
  id: string;
  doctorId: string;
  locationId: string;
  start: string;
  end: string;
  available?: boolean;
  status?: "open" | "booked" | "blocked";
};

/** Booking. */
export type Booking = {
  id: string;
  cedula?: string | null;
  cedulaIsGuardian?: boolean;
  cedulaHasRecord?: boolean;
  doctorId: string;
  locationId: string;
  slotId: string;
  patientName: string;
  phone: string;
  email: string;
  /** "cancelled" matches the Prisma BookingStatus enum. */
  status: "pending" | "confirmed" | "cancelled" | "completed" | "no_show";
  start: string;
  end: string;
  createdAt: string;
  /** ISO timestamp when the doctor cancelled the booking. */
  cancelledAt?: string;
  /** Optional message the doctor sent to the patient when cancelling. */
  cancellationReason?: string;
  /** Who cancelled (absent on older rows = the doctor). */
  cancelledBy?: "doctor" | "patient";
  /** Patient account that booked while logged in. */
  patientId?: string;
};

/** Review status. */
export type ReviewStatus = "pending" | "approved" | "rejected";

/** Review. */
export type Review = {
  id: string;
  doctorId: string;
  stars?: number;
  comment: string;
  patientDisplayName: string;
  bookingId?: string;
  createdAt: string;
  tags?: string[];
  status: ReviewStatus;
};

/** Login response. */
export type AuthTokenResponse = {
  token: string;
  doctor?: DoctorSummary;
  admin?: { id: string; username: string; email?: string };
};

/** Booking error codes. */
export type BookingErrorCode =
  | "SLOT_NOT_FOUND"
  | "SLOT_NOT_OPEN"
  | "SLOT_ALREADY_BOOKED"
  | "SLOT_BLOCKED"
  | "MISSING_PATIENT_FIELDS"
  | "DOCTOR_NOT_FOUND";

/** Standard API error body (Step 14): `error` is an object; older bodies had a string. */
export type ApiErrorObject = {
  code?: string;
  /** Spanish, user-friendly message. */
  message?: string;
  /** Matches the X-Request-Id header; searchable in /admin → Registro. */
  requestId?: string | null;
  detail?: string;
};

/** API error body. */
export type ApiErrorBody = {
  error?: string | ApiErrorObject;
  requestId?: string;
  code?: BookingErrorCode | string;
  /** Offending list index for list validation errors (e.g. education rows). */
  index?: number;
  /** Offending field for single-field validation errors (e.g. INVALID_URL). */
  field?: string;
};

/** Slot generation result. */
export type SlotGenerateResult = {
  ok: boolean;
  doctorId: string;
  created: number;
  skippedOverlapping: number;
  totalInRange: number;
  openCount: number;
};

/** Doctor search filters. */
export type DoctorSearchParams = {
  q?: string;
  name?: string;
  specialty?: string;
  subspecialty?: string;
  /** Only female/male; omit for any. */
  gender?: Gender;
  /** Spoken language code (e.g. es, en, fr, ht). */
  language?: string;
  /** User search origin latitude. */
  lat?: number;
  /** User search origin longitude. */
  lng?: number;
  /** Search radius in km (API defaults to 10 km when lat/lng present; 0 = unlimited). */
  radiusKm?: number;
};

/** Plan interval. */
export type PlanInterval = "monthly" | "yearly";

/** Doctor billing state. */
export type BillingStatus = {
  mode: "fake" | "stripe";
  doctorId: string;
  subscriptionStatus: string;
  /** DoctoresRD plan on file (item 20); null without a plan. */
  plan?: PlanInterval | null;
  /** 500 (monthly) / 5400 (yearly); null without a plan. */
  planAmountDop?: number | null;
  /** Renewal payment failed: profile public until this date, then inactive. */
  paymentGraceUntil?: string | null;
  /** Whether the public can see the profile right now. */
  publiclyVisible?: boolean;
  /** Next renewal date when known (only while active and not canceling). */
  subscriptionRenewsAt?: string | null;
  /** Doctor canceled: still active (and public) until subscriptionEndsAt, no more charges. */
  subscriptionCancelAtPeriodEnd?: boolean;
  /** End of the period already paid, only while cancel-pending. */
  subscriptionEndsAt?: string | null;
  isBoosted: boolean;
  boostExpiresAt: string | null;
  verificationStatus?: DoctorSummary["verificationStatus"];
  licenseVerifiedUntil?: string | null;
  /** Free plan for now (API with FREE_MODE); absent on older APIs. */
  freeMode?: boolean;
};

/** Subscription change result. */
export type SubscriptionChangeResult = {
  mode: "fake" | "stripe";
  status: BillingStatus;
  message: string;
};

/** Checkout result. */
export type BillingCheckoutResult =
  | {
      mode: "fake";
      status: BillingStatus;
      message: string;
    }
  | {
      mode: "stripe";
      checkoutUrl: string;
      sessionId: string;
    };

/** Calendar connection state. */
export type CalendarStatus = {
  connected: boolean;
  email?: string;
  connectedAt?: string;
  /** Server has Google OAuth credentials (or demo mode). Missing on old APIs. */
  configured?: boolean;
  /** Demo mode — no real Google events are created. */
  fake?: boolean;
};

/** POST /doctors/me/bookings/:id/cancel */
export type CancelBookingResult = {
  booking: Booking;
  emailSent: boolean;
  emailError?: "not_configured" | "invalid_recipient" | "send_failed";
  calendar: "deleted" | "no_event" | "not_connected" | "failed";
};

/** Calendar connect result. */
export type CalendarConnectResult = {
  url: string;
  fake?: boolean;
};

/** Doctor-blocked time ("Bloquear horario"). Mirrors @doctoresrd/shared ScheduleBlock. */
export type ScheduleBlock = {
  id: string;
  doctorId: string;
  /** null / undefined = all practice locations */
  locationId?: string | null;
  /** YYYY-MM-DD, inclusive */
  startDate: string;
  /** YYYY-MM-DD, inclusive */
  endDate: string;
  allDay: boolean;
  startTime?: string | null;
  endTime?: string | null;
  note?: string | null;
  createdAt: string;
  /** Upcoming bookings the doctor kept inside the block. */
  bookingsInside?: Booking[];
};

/** Schedule block request. */
export type ScheduleBlockRequest = {
  startDate: string;
  endDate: string;
  allDay: boolean;
  startTime?: string;
  endTime?: string;
  /** "" / undefined = all locations */
  locationId?: string;
  note?: string;
};

/** POST /doctors/me/blocks */
export type CreateScheduleBlockResult = {
  block: ScheduleBlock;
  cancelled: Array<
    { booking: Booking } & Pick<CancelBookingResult, "emailSent" | "emailError">
  >;
  kept: Booking[];
  cancelFailed: Array<{ bookingId: string; code: string; error: string }>;
};

/** Admin doctor row: summary + plan info (item 20). */
export type AdminDoctorRow = DoctorSummary & {
  /** Admin "oculto": hidden from the public even when verified. */
  hidden?: boolean;
  plan?: PlanInterval | null;
  planAmountDop?: number | null;
  subscriptionRenewsAt?: string | null;
  subscriptionCancelAtPeriodEnd?: boolean;
  subscriptionEndsAt?: string | null;
  paymentGraceUntil?: string | null;
  publiclyVisible?: boolean;
};
