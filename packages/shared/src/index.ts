/** Shared types and utilities for DoctoresRD monorepo. */
import type { Gender } from "./gender";
import type { EducationEntry } from "./education";
import { normalizeProfileUrl, profileLinkHref } from "./profileUrls";

export const APP_NAME = "DoctoresRD" as const;

export type HealthResponse = {
  ok: boolean;
};

export type Specialty = {
  id: string;
  name: string;
  nameEs: string;
  subspecialties: Subspecialty[];
};

export type Subspecialty = {
  id: string;
  specialtyId: string;
  name: string;
  nameEs: string;
};

export type PracticeLocation = {
  id: string;
  doctorId: string;
  name: string;
  address: string;
  /** Optional city/sector part of the consultorio address (display only). */
  city?: string;
  /** Optional map coordinates — used for distance/radius search. */
  lat?: number;
  lng?: number;
  phone?: string;
};

/** Weekly opening hours, in Dominican wall-clock time (see drTime.ts). */
export type WeeklyHours = {
  locationId: string;
  /** 0 = Sunday … 6 = Saturday (Dominican calendar day) */
  dayOfWeek: number;
  /** "HH:mm", Dominican time */
  openTime: string;
  /** "HH:mm", Dominican time */
  closeTime: string;
};

export type VerificationStatus = "none" | "pending" | "verified" | "rejected";

export type DoctorSummary = {
  id: string;
  name: string;
  email?: string;
  /** null = not specified (legacy "other" values were migrated to null). */
  gender: Gender | null;
  specialtyId: string;
  specialtyName: string;
  specialtyNameEs?: string;
  subspecialtyId?: string;
  subspecialtyName?: string;
  subspecialtyNameEs?: string;
  /**
   * Place label derived from the doctor's consultorio(s) (primary, or nearest
   * when searching by location). Absent when the doctor has no consultorio.
   * There is no doctor-level city: what matters is where the consultorio is.
   */
  locationLabel?: string;
  photoUrl?: string;
  /** LinkedIn-style profile banner; falls back to brand gradient when absent. */
  coverUrl?: string;
  websiteUrl?: string;
  publicationsUrl?: string;
  instagramUrl?: string;
  ratingsAvg: number;
  ratingsCount: number;
  isBoosted: boolean;
  /** ISO timestamp when the current boost ends; inactive when <= now. */
  boostExpiresAt?: string | null;
  /** 0–1 fraction of near-term slots already booked (fairness demo). */
  scheduleFullness: number;
  active: boolean;
  subscriptionStatus: "none" | "active" | "past_due" | "canceled";
  /** Dominican exequátur number submitted for verification. */
  exequaturNumber?: string;
  /** Specialty catalog id used for the exequátur verification request. */
  exequaturSpecialtyId?: string;
  verificationStatus: VerificationStatus;
  licenseVerifiedUntil?: string | null;
};

/** Fee (Dominican pesos) for exequátur verification. */
export const EXEQUATUR_VERIFY_AMOUNT_DOP = 500;

/** Monthly doctor subscription fee (Dominican pesos). */
export const MONTHLY_SUBSCRIPTION_AMOUNT_DOP = 200;

/** Listing boost fee (Dominican pesos) per day — RD$100.00 DOP. */
export const BOOST_AMOUNT_DOP = 100;

/**
 * Stripe minor units for RD$100.00 DOP (centavos).
 * Configure STRIPE_PRICE_BOOST as a one-time DOP price of 100.00 (unit_amount 10000).
 */
export const BOOST_AMOUNT_STRIPE_CENTAVOS = 10000;

/** Boost duration from purchase/activation (24 hours). */
export const BOOST_DURATION_MS = 24 * 60 * 60 * 1000;

export type DoctorProfile = DoctorSummary & {
  bio?: string;
  /** Formación: ordered entries (institution + title + optional years). */
  education: EducationEntry[];
  languages: string[];
  locations: PracticeLocation[];
  hours: WeeklyHours[];
};

export type Slot = {
  id: string;
  doctorId: string;
  locationId: string;
  start: string;
  end: string;
  available: boolean;
};

export type Booking = {
  id: string;
  doctorId: string;
  locationId: string;
  slotId: string;
  patientName: string;
  phone: string;
  email: string;
  /** "cancelled" matches the Prisma BookingStatus enum. */
  status: "pending" | "confirmed" | "cancelled" | "completed";
  start: string;
  end: string;
  createdAt: string;
  /** ISO timestamp when the doctor cancelled the booking. */
  cancelledAt?: string;
  /** Optional message the doctor sent to the patient when cancelling. */
  cancellationReason?: string;
};

/** Moderation lifecycle for patient reviews. */
export type ReviewStatus = "pending" | "approved" | "rejected";

export type Review = {
  id: string;
  doctorId: string;
  /** @deprecated Star ratings removed from product UI; optional for legacy data. */
  stars?: number;
  comment: string;
  patientDisplayName: string;
  bookingId?: string;
  createdAt: string;
  tags?: string[];
  /** New reviews start pending until the doctor accepts or declines. */
  status: ReviewStatus;
  /**
   * Server-only: hashed submitter IP for self-review abuse detection.
   * Never expose to SPA responses.
   */
  submitterIpHash?: string;
  /** Server-only optional soft fingerprint from client header. */
  submitterFingerprint?: string;
};

export function isApprovedReview(r: { status?: ReviewStatus | string | null }): boolean {
  return r.status === "approved";
}

export function isPendingReview(r: { status?: ReviewStatus | string | null }): boolean {
  return r.status === "pending";
}

export type FeaturedTag = {
  id: string;
  count: number;
};

export type DoctorProfileWithTags = DoctorProfile & {
  tagCounts?: FeaturedTag[];
  featuredTags?: FeaturedTag[];
};

export type AuthTokenResponse = {
  token: string;
  doctor?: DoctorSummary;
  admin?: { id: string; username: string; email?: string };
};

export type AdminDoctorRow = DoctorSummary;

/** Calendar exception overriding weekly hours for a date. */
export type AvailabilityException = {
  id: string;
  doctorId: string;
  locationId?: string;
  /** Dominican calendar date (YYYY-MM-DD); for a full ISO string the date portion is used. */
  date: string;
  type: "block" | "special_hours";
  /** "HH:mm", Dominican time */
  openTime?: string;
  /** "HH:mm", Dominican time */
  closeTime?: string;
  note?: string;
};

export type SlotStatus = "open" | "booked" | "blocked";

/** Mutable slot record used by generation + booking (mirrors Prisma Slot). */
export type SlotRecord = {
  id: string;
  doctorId: string;
  locationId: string;
  start: string;
  end: string;
  status: SlotStatus;
};

/** Default doctor search radius (miles) when lat/lng are provided. */
export const DEFAULT_SEARCH_RADIUS_MILES = 5;

/**
 * Finite search radius choices in the UI (miles).
 * Order: 5 (default), 10, 15, 100.
 */
export const SEARCH_RADIUS_OPTIONS_MILES = [5, 10, 15, 100] as const;

/**
 * Sentinel for "Sin límite": no distance exclusion.
 * When lat/lng are present, radiusMiles=0 means unlimited (sort by distance only).
 */
export const SEARCH_RADIUS_UNLIMITED_MILES = 0;

/** True when radius means no distance filter (0 or negative). */
export function isUnlimitedSearchRadius(radiusMiles: number | undefined | null): boolean {
  return radiusMiles !== undefined && radiusMiles !== null && !Number.isNaN(radiusMiles) && radiusMiles <= 0;
}

export const DEFAULT_SLOT_LENGTH_MINUTES = 30;

export type BookingErrorCode =
  | "SLOT_NOT_FOUND"
  | "SLOT_NOT_OPEN"
  | "SLOT_ALREADY_BOOKED"
  | "MISSING_PATIENT_FIELDS"
  | "SLOT_BLOCKED"
  | "DOCTOR_NOT_FOUND";

/**
 * @deprecated Use normalizeProfileUrl / profileLinkHref (profileUrls.ts).
 * Kept as a thin wrapper: returns the normalized URL; throws INVALID_URL on invalid input.
 */
export function normalizeOptionalUrl(raw: unknown): string | undefined {
  const r = normalizeProfileUrl(raw);
  if (!r.ok) throw new Error("INVALID_URL");
  return r.value;
}

/** @deprecated Use profileLinkHref. */
export function hrefForUrl(raw: string | undefined | null): string | null {
  return profileLinkHref(raw);
}

export { SPECIALTY_CATALOG, findSpecialty, findSubspecialty, countSubspecialties } from "./specialtiesCatalog";
export {
  REVIEW_TAG_IDS,
  FEATURED_TAG_MIN_COUNT,
  HIGHLY_RECOMMENDED_MIN_TAG_COUNT,
  RECOMENDADO_TAG,
  PUNCTUAL_TAG,
  PUNCTUAL_MIN_REVIEWS,
  LEGACY_REVIEW_TAG_ALIASES,
  normalizeReviewTagId,
  sanitizeReviewTags,
  countReviewTags,
  featuredReviewTags,
} from "./reviewTags";
export type { ReviewTagId, TagCount } from "./reviewTags";

export {
  LANGUAGE_CATALOG,
  PINNED_LANGUAGE_CODES,
  MAX_DOCTOR_LANGUAGES,
  foldLanguageText,
  normalizeLanguageCode,
  findLanguage,
  isKnownLanguage,
  languageLabel,
  sanitizeLanguageList,
  doctorSpeaksLanguage,
  languageOptions,
  filterLanguageOptions,
} from "./languagesCatalog";
export type { SpokenLanguage, LanguageUiLang, LanguageOption } from "./languagesCatalog";

export {
  MAX_SCHEDULE_BLOCK_DAYS,
  MAX_SCHEDULE_BLOCK_NOTE_LENGTH,
  parseBlockDate,
  parseBlockTime,
  validateScheduleBlockInput,
  scheduleBlockIntervals,
  scheduleBlockAppliesToLocation,
  scheduleBlockCovers,
  findCoveringBlock,
  scheduleBlockEndsAt,
} from "./scheduleBlocks";
export type {
  ScheduleBlock,
  ScheduleBlockInput,
  ScheduleBlockErrorCode,
  ValidateScheduleBlockResult,
} from "./scheduleBlocks";

export { GENDERS, isGender, parseGenderInput } from "./gender";
export type { Gender, ParseGenderResult } from "./gender";
export {
  EDUCATION_MAX_ENTRIES,
  EDUCATION_INSTITUTION_MAX_LENGTH,
  EDUCATION_TITLE_MAX_LENGTH,
  EDUCATION_MIN_YEAR,
  educationMaxYear,
  parseEducationInput,
  coerceEducation,
} from "./education";
export type { EducationEntry, EducationErrorCode, ParseEducationResult } from "./education";
export {
  PROFILE_URL_FIELDS,
  PROFILE_URL_MAX_LENGTH,
  profileUrlKind,
  isBareDomain,
  normalizeProfileUrl,
  normalizeProfileUrlField,
  profileLinkHref,
  profileUrlInputText,
  hasExplicitScheme,
} from "./profileUrls";
export type {
  ProfileUrlField,
  ProfileUrlKind,
  ProfileUrlErrorCode,
  NormalizeProfileUrlResult,
} from "./profileUrls";

export {
  locationAddressLine,
  locationOptionLabel,
  consultorioPlaceLabel,
  doctorLocationLabel,
} from "./locationLabels";

export {
  PROBLEM_REPORT_TYPES,
  PROBLEM_REPORT_TYPE_LABELS,
  REPORT_DESCRIPTION_MIN_LENGTH,
  REPORT_DESCRIPTION_MAX_LENGTH,
  REPORT_EMAIL_MAX_LENGTH,
  REPORT_PAGE_URL_MAX_LENGTH,
  REPORT_USER_AGENT_MAX_LENGTH,
  REPORT_HONEYPOT_FIELD,
  isProblemReportType,
  problemReportTypeLabel,
  validateProblemReport,
  isProblemReportHoneypotHit,
} from "./problemReports";
export type {
  ProblemReportType,
  ProblemReportInput,
  ProblemReport,
  ProblemReportErrorCode,
  ValidateProblemReportResult,
} from "./problemReports";

export {
  DR_TIME_ZONE,
  DR_UTC_OFFSET_MINUTES,
  isValidInstant,
  parseDateKey,
  parseHm,
  toDrWallClock,
  fromDrWallClock,
  drWallClockToIso,
  drDateKey,
  drTodayKey,
  addDaysToDateKey,
  dateKeyDayOfWeek,
  drWeekStartMonday,
  drDayStart,
  dateKeyFromInput,
  formatDrTime,
  formatDrDate,
  formatDrDateTime,
} from "./drTime";
export type { DrLang, DrWallClock, DrDateStyle, InstantInput } from "./drTime";

export {
  isUpcomingBooking,
  bookingGroup,
  partitionBookings,
  sortBookingsForList,
} from "./bookingOrder";
export type { BookingOrderShape, BookingGroup } from "./bookingOrder";
