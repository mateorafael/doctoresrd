/** Shared types and utilities for DoctoresRD monorepo. */
import type { Gender } from "./gender";
import type { EducationEntry } from "./education";
import { normalizeProfileUrl, profileLinkHref } from "./profileUrls";

/** App name. */
export const APP_NAME = "DoctoresRD" as const;

/** Health check response. */
export type HealthResponse = {
  ok: boolean;
};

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

/** Exequátur verification status. */
export type VerificationStatus = "none" | "pending" | "verified" | "rejected";

/** Doctor in search results. */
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

/**
 * Fields of DoctorSummary/DoctorProfile that are private to the doctor and admins.
 * Public responses (search list, public profile) must not include them; they
 * stay in authenticated `/doctors/me`, auth responses and admin views.
 */
export const PRIVATE_DOCTOR_FIELDS = [
  "email",
  "exequaturNumber",
  "exequaturSpecialtyId",
] as const;

/** Doctor field never sent publicly. */
export type PrivateDoctorField = (typeof PRIVATE_DOCTOR_FIELDS)[number];

/** Doctor card as returned by public search (`GET /doctors`). */
export type PublicDoctorSummary = Omit<DoctorSummary, PrivateDoctorField>;

/**
 * Strip private fields from a doctor object for public responses.
 * Verification requests that are still pending (or were rejected) are internal
 * admin state, so the public view only distinguishes "verified" from "none";
 * a plan in payment grace ("past_due") is shown publicly as "active".
 */
export function toPublicDoctor<T extends Partial<DoctorSummary>>(
  d: T
): Omit<T, PrivateDoctorField> {
  const out: Record<string, unknown> = { ...d };
  for (const k of PRIVATE_DOCTOR_FIELDS) delete out[k];
  // WhatsApp is public ONLY when the doctor ticked "mostrar públicamente"; the flag itself stays private.
  const { whatsappNumber, whatsappPublic } = out as { whatsappNumber?: unknown; whatsappPublic?: unknown };
  delete out.whatsappPublic;
  if (!(whatsappPublic === true && typeof whatsappNumber === "string" && whatsappNumber)) delete out.whatsappNumber;
  if ("verificationStatus" in out) {
    out.verificationStatus = out.verificationStatus === "verified" ? "verified" : "none";
    if (out.verificationStatus !== "verified") out.licenseVerifiedUntil = null;
  }
  if (out.subscriptionStatus === "past_due") out.subscriptionStatus = "active";
  return out as Omit<T, PrivateDoctorField>;
}

/**
 * DoctoresRD plan (item 20): ONE recurring plan that makes the profile public and
 * includes the exequátur verification (the verified seal still needs admin approval).
 * Replaces the old RD$200/month subscription + separate RD$500 verification fee.
 */
export type PlanInterval = "monthly" | "yearly";

/** Plan intervals. */
export const PLAN_INTERVALS: readonly PlanInterval[] = ["monthly", "yearly"] as const;

/** Monthly plan (Dominican pesos), charged every month until canceled. */
export const PLAN_MONTHLY_AMOUNT_DOP = 500;

/** Yearly plan discount vs. 12 monthly payments. */
export const PLAN_YEARLY_DISCOUNT_PERCENT = 10;

/** Yearly plan: 12 × RD$500 = RD$6,000 minus 10% = RD$5,400, charged every year. */
export const PLAN_YEARLY_AMOUNT_DOP =
  (PLAN_MONTHLY_AMOUNT_DOP * 12 * (100 - PLAN_YEARLY_DISCOUNT_PERCENT)) / 100;

/** Plan prices in DOP. */
export const PLAN_AMOUNT_DOP: Record<PlanInterval, number> = {
  monthly: PLAN_MONTHLY_AMOUNT_DOP,
  yearly: PLAN_YEARLY_AMOUNT_DOP,
};

/** Stripe Price lookup_keys (created on first use when missing; see README). */
export const PLAN_STRIPE_LOOKUP_KEYS: Record<PlanInterval, string> = {
  monthly: "plan_monthly_dop_500",
  yearly: "plan_yearly_dop_5400",
};

/** True for a plan interval. */
export function isPlanInterval(v: unknown): v is PlanInterval {
  return v === "monthly" || v === "yearly";
}

/**
 * Days a plan whose renewal payment failed stays public (Stripe keeps retrying).
 * After that the profile goes inactive until the payment succeeds.
 */
export const PLAN_PAYMENT_GRACE_DAYS = 7;

/** Listing boost ("impulso"): RD$500, one-time payment, lasts 3 days. */
export const BOOST_AMOUNT_DOP = 500;

/** Stripe minor units for RD$500.00 DOP (centavos). */
export const BOOST_AMOUNT_STRIPE_CENTAVOS = BOOST_AMOUNT_DOP * 100;

/** Boost duration from purchase/activation: 3 days (72 hours). */
export const BOOST_DURATION_HOURS = 72;
/** Boost duration in ms. */
export const BOOST_DURATION_MS = BOOST_DURATION_HOURS * 60 * 60 * 1000;

/** Stripe lookup key of the boost price. */
export const BOOST_STRIPE_LOOKUP_KEY = "boost_3d_dop_500";

/** Full doctor profile. */
export type DoctorProfile = DoctorSummary & {
  /** Admin "oculto": hidden from the public (search, profile, booking); can still log in. */
  hidden?: boolean;
  bio?: string;
  /** WhatsApp, digits with country code ("18095551234"). Private unless whatsappPublic. */
  whatsappNumber?: string;
  /** The doctor chose to show the WhatsApp button on the public profile. */
  whatsappPublic?: boolean;
  /** Formación: ordered entries (institution + title + optional years). */
  education: EducationEntry[];
  languages: string[];
  locations: PracticeLocation[];
  hours: WeeklyHours[];
};

/** Bookable slot. */
export type Slot = {
  id: string;
  doctorId: string;
  locationId: string;
  start: string;
  end: string;
  available: boolean;
};

/** Booking. */
export type Booking = {
  /** Stable calendar resource generation; incremented only on reschedule. */
  calendarRevision?: number;
  id: string;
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
  /** Patient account that made the booking while logged in (never matched by email). */
  patientId?: string;
  /** Cédula given at booking (11 digits, no dashes). Never sent in emails. */
  cedula?: string;
  /** True when `cedula` is the tutor's (minor dependent without a cédula). */
  cedulaIsGuardian?: boolean;
  /** Doctor views only: a patient record with this cédula exists (open it via /patients/lookup). */
  cedulaHasRecord?: boolean;
};

/** Moderation lifecycle for patient reviews. */
export type ReviewStatus = "pending" | "approved" | "rejected";

/** Review. */
export type Review = {
  id: string;
  doctorId: string;
  /** @deprecated Star ratings removed from product UI; optional for legacy data. */
  stars?: number;
  comment: string;
  patientDisplayName: string;
  bookingId?: string;
  /** Logged-in patient who wrote it (EMR phase 1). Server-only: never public. */
  patientId?: string;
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

/** Published review. */
export function isApprovedReview(r: { status?: ReviewStatus | string | null }): boolean {
  return r.status === "approved";
}

/** Pending review. */
export function isPendingReview(r: { status?: ReviewStatus | string | null }): boolean {
  return r.status === "pending";
}

/** Featured tag. */
export type FeaturedTag = {
  id: string;
  count: number;
};

/** Profile with featured tags. */
export type DoctorProfileWithTags = DoctorProfile & {
  tagCounts?: FeaturedTag[];
  featuredTags?: FeaturedTag[];
};

/** Public profile (`GET /doctors/:id` for anonymous visitors / other users). */
export type PublicDoctorProfile = Omit<DoctorProfileWithTags, PrivateDoctorField>;

/** Login response. */
export type AuthTokenResponse = {
  token: string;
  doctor?: DoctorSummary;
  admin?: { id: string; username: string; email?: string };
};

/** Admin doctor row. */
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

/** Slot status. */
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

/** Kilometres per statute mile (only used to read legacy `radiusMiles` queries). */
export const KM_PER_MILE = 1.609344;

/** Default doctor search radius (km) when lat/lng are provided. */
export const DEFAULT_SEARCH_RADIUS_KM = 10;

/**
 * Finite search radius choices in the UI (km).
 * Order: 5, 10 (default), 25, 50, 100.
 */
export const SEARCH_RADIUS_OPTIONS_KM = [5, 10, 25, 50, 100] as const;

/**
 * Sentinel for "Sin límite": no distance exclusion.
 * When lat/lng are present, radiusKm=0 means unlimited (sort by distance only).
 */
export const SEARCH_RADIUS_UNLIMITED_KM = 0;

/** True when radius means no distance filter (0 or negative). */
export function isUnlimitedSearchRadius(radiusKm: number | undefined | null): boolean {
  return radiusKm !== undefined && radiusKm !== null && !Number.isNaN(radiusKm) && radiusKm <= 0;
}

/**
 * Search radius in km from a /doctors query: `radiusKm` (current) wins; a legacy
 * `radiusMiles` (old cached web bundles) is converted once (mi × 1.609344).
 * undefined = not given / not a number.
 */
export function radiusKmFromQuery(q: { radiusKm?: unknown; radiusMiles?: unknown }): number | undefined {
  const num = (v: unknown) => {
    if (v === undefined || v === null || v === "") return undefined;
    const n = Number(Array.isArray(v) ? v[0] : v);
    return Number.isNaN(n) ? undefined : n;
  };
  const km = num(q.radiusKm);
  if (km !== undefined) return km;
  const mi = num(q.radiusMiles);
  if (mi !== undefined) return mi <= 0 ? mi : mi * KM_PER_MILE;
  return undefined;
}

/** Default slot length. */
export const DEFAULT_SLOT_LENGTH_MINUTES = 30;

/** Booking error codes. */
export type BookingErrorCode =
  | "SLOT_NOT_FOUND"
  | "SLOT_NOT_OPEN"
  | "SLOT_IN_PAST"
  | "INVALID_CEDULA"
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
  isHttpPageUrl,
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

export {
  EVENT_LEVELS,
  EVENT_TYPES,
  EVENT_TYPE_LABELS,
  CLIENT_ERROR_KINDS,
  CLIENT_ERROR_MAX_BYTES,
  isEventLevel,
  isEventType,
} from "./events";
export type {
  AppEvent,
  AdminEventsPage,
  AdminEventsSummary,
  ClientErrorReport,
  EventLevel,
  EventType,
} from "./events";

export {
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MAX_BYTES,
  checkPasswordPolicy,
  safeHttpUrl,
} from "./security";
export type { PasswordPolicyCode, PasswordPolicyResult } from "./security";

export {
  FACILITY_KINDS,
  isFacilityKind,
  PATIENT_LOOKUP_ROLES,
  canLookupPatients,
  CEDULA_DIGITS,
  normalizeCedula,
  formatCedula,
  maskCedula,
  cedulaCheckDigitOk,
  RECOVERY_CODE_ALPHABET,
  RECOVERY_CODE_LENGTH,
  RECOVERY_CODE_TTL_DAYS,
  normalizeRecoveryCode,
  formatRecoveryCode,
  BLOOD_TYPES,
  PHARMACY_PLAN_MONTHLY_AMOUNT_DOP,
  LAB_PLAN_MONTHLY_AMOUNT_DOP_DEFAULT,
  FACILITY_PLAN_STRIPE_LOOKUP_KEYS,
  RECORD_ENTRY_TYPES,
  PRESCRIPTION_DISPENSED_COLOR,
  RECORD_PERMISSIONS,
  RECORD_ENTRY_TYPE_ORDER,
  isRecordEntryType,
  canViewEntryType,
  canAddEntryType,
  addableEntryTypes,
  canEditMedicalBio,
  RECORD_LIMITS,
  RECORD_ATTACHMENT_MIME,
  PRESCRIPTION_MEDICATION_FIELDS,
  PRESCRIPTION_MEDICATION_REQUIRED,
  signedByLine,
  compareEntriesNewestFirst,
  normalizeBioList,
  isDispensable,
  isProcessable,
  LAB_ORDER_URGENCIES,
  LAB_ORDER_URGENCY_LABELS,
  LAB_ORDER_LIMITS,
  isLabOrderUrgency,
  isVoidedPrescription,
  PATIENT_TAG_CATEGORIES,
  PATIENT_TAG_FIELD,
  isPatientTagCategory,
  normalizePatientTag,
  sameTag,
  isFacilityVerificationCurrent,
  isFacilityLicenseExpired,
  facilityLicenseUntilFromDay,
  normalizeRnc,
  formatRnc,
  rncKind,
  DGII_RNC_LOOKUP_URL,
  ageFromBirthDate,
  parseBirthDate,
  DEPENDENT_ADULT_AGE,
  drAgeFromBirthDate,
  isDependentAge,
  isMigratableAge,
  CODE_SYSTEMS,
  isCodeSystem,
  CODED_ITEMS_MAX,
  CODEABLE_ENTRY_TYPES,
} from "./emr";
export {
  INSURER_OTHER,
  INSURERS,
  INSURANCE_MAX_POLICIES,
  INSURANCE_LIMITS,
  getInsurer,
  normalizeInsurances,
  maskPolicyNumber,
  insuranceLabel,
  insuranceExpired,
  insurancePriorityLabel,
  insuranceAuditDiff,
} from "./insurance";
export type { InsurancePolicy, InsuranceResult } from "./insurance";
export type {
  AccountRole,
  FacilityKind,
  BloodType,
  PatientSelf,
  PatientLookupResult,
  DependentSummary,
  DependentInfo,
  CreateDependentInput,
  MigrateDependentInput,
  MigrateDependentResult,
  RecoveryCodeResult,
  ClaimCodeCheck,
  CreateUnclaimedPatientInput,
  PatientLookupHistoryItem,
  FacilitySubscriptionStatus,
  FacilitySelf,
  FacilityBillingStatus,
  AccountAuthResponse,
  AccessLogAction,
  AccessLogEntry,
  AccessLogView,
  AccessLogPage,
  RecordEntryType,
  RecordEntry,
  RecordAttachmentMime,
  PrescriptionMedication,
  PrescriptionData,
  VaccinationData,
  LabOrderData,
  LabOrderTest,
  LabOrderUrgency,
  RecordEntryData,
  CodeSystem,
  CodedItem,
  RecordAttachmentMeta,
  PatientRecordView,
  AdminFacilityRow,
  FacilityAlert,
  PatientTagCategory,
  PatientTagChange,
  FacilityAlertKind,
} from "./emr";
export {
  LEGAL_VERSION,
  LEGAL_OPERATOR_NAME,
  LEGAL_OPERATOR_ADDRESS,
  LEGAL_OPERATOR_RNC_NOTE,
  needsTermsAcceptance,
} from "./legal";
export * from "./business";

export {
  DR_AREA_CODES,
  WHATSAPP_MAX_INPUT_LENGTH,
  formatWhatsappDisplay,
  normalizeWhatsapp,
  whatsappLink,
  whatsappMessage,
  type NormalizeWhatsappResult,
  type WhatsappErrorCode,
} from "./whatsapp";
export * from "./dental";
export { REFERRAL_NOTE_MAX, REFERRAL_SIGNATURE_MAX_BYTES } from "./emr";
export type { CreateReferralInput, ReferralDoctorRef, ReferralSummary, ReferralDetail, ReferralInbox } from "./emr";
export { LAB_RESULTS_URL_MAX, LAB_RESULTS_CODE_MAX, LAB_RESULTS_NOTE_MAX, normalizeLabResultsUrl } from "./emr";
export type { LabResultsLink } from "./emr";
export * from "./paymentTerms";
