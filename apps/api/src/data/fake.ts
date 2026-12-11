/**
 * Demo/fake data: doctors, locations, reviews and bookings used in fake-data
 * mode (local development and demo.doctoresrd.com) and as the in-memory working
 * set that the persistence layer mirrors to Postgres in production.
 */
import type {
  Booking,
  DoctorProfile,
  DoctorSummary,
  PracticeLocation,
  Review,
  WeeklyHours,
} from "@doctoresrd/shared";
import { SPECIALTY_CATALOG, doctorLocationLabel } from "@doctoresrd/shared";
import { isBoostActive } from "../services/boostFairness";
import { isInPaymentGrace } from "./planGrace";
import { isVerificationCurrent } from "../services/billingGuards";
import { isFreeMode } from "../services/freeMode";
import { seedDemoInMemory } from "../config/dataMode";
import { newEntityId } from "./ids";

/** Specialty catalog (shared with the web app). */
export const specialties = SPECIALTY_CATALOG;

const locations: PracticeLocation[] = [
  {
    id: "loc-1",
    doctorId: "doc-1",
    name: "Clínica del Corazón",
    address: "Av. Winston Churchill 1099",
    city: "Santo Domingo",
    lat: 18.4725,
    lng: -69.9392,
    phone: "+1-809-555-0101",
  },
  {
    id: "loc-2",
    doctorId: "doc-1",
    name: "Centro Médico Piantini",
    address: "Calle Piantini 45, Piantini",
    city: "Santo Domingo",
    lat: 18.4665,
    lng: -69.9435,
    phone: "+1-809-555-0102",
  },
  {
    id: "loc-3",
    doctorId: "doc-2",
    name: "Derma Beauty Santiago",
    address: "Calle del Sol 220",
    city: "Santiago",
    lat: 19.4517,
    lng: -70.697,
    phone: "+1-809-555-0201",
  },
  {
    id: "loc-4",
    doctorId: "doc-3",
    name: "Pediatría Este",
    address: "Av. España 88",
    city: "Santo Domingo Este",
    lat: 18.4881,
    lng: -69.857,
    phone: "+1-809-555-0301",
  },
  {
    id: "loc-5",
    doctorId: "doc-4",
    name: "Consultorio Dr. Pérez",
    address: "Calle Duarte 12, Centro",
    city: "La Romana",
    lat: 18.4273,
    lng: -68.9728,
    phone: "+1-809-555-0401",
  },
  {
    id: "loc-6",
    doctorId: "doc-5",
    name: "Gineco Salud",
    address: "Av. Independencia 500, Gazcue",
    city: "Santo Domingo",
    lat: 18.455,
    lng: -69.931,
    phone: "+1-809-555-0501",
  },
  {
    id: "loc-7",
    doctorId: "doc-6",
    name: "Clínica Dental Naco",
    address: "Calle Rafael Augusto Sánchez 45",
    city: "Santo Domingo",
    lat: 18.4702,
    lng: -69.9418,
    phone: "+1-809-555-0601",
  },
];

const hours: WeeklyHours[] = [
  { locationId: "loc-1", dayOfWeek: 1, openTime: "09:00", closeTime: "17:00" },
  { locationId: "loc-1", dayOfWeek: 2, openTime: "09:00", closeTime: "17:00" },
  { locationId: "loc-1", dayOfWeek: 3, openTime: "09:00", closeTime: "17:00" },
  { locationId: "loc-1", dayOfWeek: 4, openTime: "09:00", closeTime: "17:00" },
  { locationId: "loc-1", dayOfWeek: 5, openTime: "09:00", closeTime: "13:00" },
  { locationId: "loc-2", dayOfWeek: 2, openTime: "14:00", closeTime: "19:00" },
  { locationId: "loc-2", dayOfWeek: 4, openTime: "14:00", closeTime: "19:00" },
  { locationId: "loc-3", dayOfWeek: 1, openTime: "10:00", closeTime: "18:00" },
  { locationId: "loc-3", dayOfWeek: 3, openTime: "10:00", closeTime: "18:00" },
  { locationId: "loc-3", dayOfWeek: 5, openTime: "10:00", closeTime: "16:00" },
  { locationId: "loc-4", dayOfWeek: 1, openTime: "08:00", closeTime: "16:00" },
  { locationId: "loc-4", dayOfWeek: 2, openTime: "08:00", closeTime: "16:00" },
  { locationId: "loc-4", dayOfWeek: 3, openTime: "08:00", closeTime: "16:00" },
  { locationId: "loc-4", dayOfWeek: 4, openTime: "08:00", closeTime: "16:00" },
  { locationId: "loc-4", dayOfWeek: 5, openTime: "08:00", closeTime: "12:00" },
  { locationId: "loc-5", dayOfWeek: 1, openTime: "09:00", closeTime: "15:00" },
  { locationId: "loc-5", dayOfWeek: 3, openTime: "09:00", closeTime: "15:00" },
  { locationId: "loc-5", dayOfWeek: 5, openTime: "09:00", closeTime: "15:00" },
  { locationId: "loc-6", dayOfWeek: 2, openTime: "09:00", closeTime: "17:00" },
  { locationId: "loc-6", dayOfWeek: 4, openTime: "09:00", closeTime: "17:00" },
  { locationId: "loc-6", dayOfWeek: 6, openTime: "09:00", closeTime: "13:00" },
  { locationId: "loc-7", dayOfWeek: 1, openTime: "09:00", closeTime: "18:00" },
  { locationId: "loc-7", dayOfWeek: 2, openTime: "09:00", closeTime: "18:00" },
  { locationId: "loc-7", dayOfWeek: 3, openTime: "09:00", closeTime: "18:00" },
  { locationId: "loc-7", dayOfWeek: 4, openTime: "09:00", closeTime: "18:00" },
  { locationId: "loc-7", dayOfWeek: 5, openTime: "09:00", closeTime: "14:00" },
];

/**
 * All doctor profiles. Fake mode starts with the demo doctors below; database mode
 * (USE_FAKE_DATA=false) starts empty and is loaded from Postgres at startup.
 */
export const doctors: DoctorProfile[] = [];

const demoDoctors: DoctorProfile[] = [
  {
    id: "doc-1",
    name: "Dra. María Fernández",
    email: "maria.fernandez@example.com",
    gender: "female",
    specialtyId: "spec-cardiology",
    specialtyName: "Cardiology",
    specialtyNameEs: "Cardiología",
    subspecialtyId: "sub-interventional",
    subspecialtyName: "Interventional Cardiology",
    subspecialtyNameEs: "Cardiología intervencionista",
    photoUrl: "https://i.pravatar.cc/300?u=doctoresrd-doc-1",
    websiteUrl: "https://www.clinicaldelcorazon.do",
    publicationsUrl: "https://pubmed.ncbi.nlm.nih.gov/?term=Maria+Fernandez+cardiology",
    ratingsAvg: 0,
    ratingsCount: 6,
    isBoosted: true,
    scheduleFullness: 0.72,
    active: true,
    subscriptionStatus: "active",
    exequaturNumber: "12345",
    exequaturSpecialtyId: "spec-cardiology",
    verificationStatus: "verified",
    licenseVerifiedUntil: "2027-09-21T00:00:00.000Z",
    bio: "Cardióloga intervencionista con 15 años de experiencia en Santo Domingo.",
    education: [
      { institution: "Universidad Autónoma de Santo Domingo (UASD)", title: "Doctora en Medicina", startYear: 2000, endYear: 2006 },
      { institution: "Hospital Mount Sinai, Nueva York", title: "Fellowship en Cardiología intervencionista", startYear: 2008, endYear: 2011 },
    ],
    languages: ["es", "en"],
    locations: locations.filter((l) => l.doctorId === "doc-1"),
    hours: hours.filter((h) => ["loc-1", "loc-2"].includes(h.locationId)),
  },
  {
    id: "doc-2",
    name: "Dr. Luis Cabrera",
    email: "luis.cabrera@example.com",
    gender: "male",
    specialtyId: "spec-dermatology",
    specialtyName: "Dermatology",
    specialtyNameEs: "Dermatología",
    subspecialtyId: "sub-cosmetic-derm",
    subspecialtyName: "Cosmetic Dermatology",
    subspecialtyNameEs: "Dermatología cosmética",
    photoUrl: "https://i.pravatar.cc/300?u=doctoresrd-doc-2",
    websiteUrl: "https://dermabeautysantiago.do",
    instagramUrl: "https://www.instagram.com/drluiscabrera",
    ratingsAvg: 4.6,
    ratingsCount: 89,
    isBoosted: true,
    scheduleFullness: 0.45,
    active: true,
    subscriptionStatus: "active",
    exequaturNumber: "67890",
    exequaturSpecialtyId: "spec-dermatology",
    verificationStatus: "pending",
    bio: "Especialista en dermatología clínica y cosmética.",
    education: [
      { institution: "Pontificia Universidad Católica Madre y Maestra (PUCMM)", title: "Doctor en Medicina" },
      { institution: "Hospital Regional Universitario José María Cabral y Báez", title: "Residencia en Dermatología" },
    ],
    languages: ["es", "ht"],
    locations: locations.filter((l) => l.doctorId === "doc-2"),
    hours: hours.filter((h) => h.locationId === "loc-3"),
  },
  {
    id: "doc-3",
    name: "Dra. Ana Rodríguez",
    email: "ana.rodriguez@example.com",
    gender: "female",
    specialtyId: "spec-pediatrics",
    specialtyName: "Pediatrics",
    specialtyNameEs: "Pediatría",
    subspecialtyId: "sub-neonatology",
    subspecialtyName: "Neonatology",
    subspecialtyNameEs: "Neonatología",
    photoUrl: "https://i.pravatar.cc/300?u=doctoresrd-doc-3",
    ratingsAvg: 4.9,
    ratingsCount: 210,
    isBoosted: false,
    scheduleFullness: 0.88,
    active: true,
    subscriptionStatus: "active",
    verificationStatus: "none",
    bio: "Pediatra neonatóloga enfocada en cuidado integral infantil.",
    education: [
      { institution: "Universidad Nacional Pedro Henríquez Ureña (UNPHU)", title: "Doctora en Medicina" },
      { institution: "Hospital Infantil Dr. Robert Reid Cabral", title: "Fellowship en Neonatología" },
    ],
    languages: ["es", "en", "pt"],
    locations: locations.filter((l) => l.doctorId === "doc-3"),
    hours: hours.filter((h) => h.locationId === "loc-4"),
  },
  {
    id: "doc-4",
    name: "Dr. Carlos Pérez",
    email: "carlos.perez@example.com",
    gender: "male",
    specialtyId: "spec-general",
    specialtyName: "General Practice",
    specialtyNameEs: "Medicina general",
    photoUrl: "https://i.pravatar.cc/300?u=doctoresrd-doc-4",
    ratingsAvg: 4.2,
    ratingsCount: 56,
    isBoosted: false,
    scheduleFullness: 0.3,
    active: true,
    subscriptionStatus: "past_due",
    verificationStatus: "none",
    bio: "Médico general para consultas de atención primaria.",
    education: [{ institution: "Universidad Autónoma de Santo Domingo (UASD)", title: "Doctor en Medicina" }],
    languages: ["es"],
    locations: locations.filter((l) => l.doctorId === "doc-4"),
    hours: hours.filter((h) => h.locationId === "loc-5"),
  },
  {
    id: "doc-5",
    name: "Dra. Sofía Méndez",
    email: "sofia.mendez@example.com",
    gender: "female",
    specialtyId: "spec-obgyn",
    specialtyName: "Obstetrics & Gynecology",
    specialtyNameEs: "Ginecología y obstetricia",
    subspecialtyId: "sub-maternal-fetal",
    subspecialtyName: "Maternal-Fetal Medicine",
    subspecialtyNameEs: "Medicina materno-fetal",
    photoUrl: "https://i.pravatar.cc/300?u=doctoresrd-doc-5",
    ratingsAvg: 4.7,
    ratingsCount: 167,
    isBoosted: false,
    scheduleFullness: 0.55,
    active: false,
    subscriptionStatus: "canceled",
    verificationStatus: "none",
    bio: "Ginecóloga especialista en medicina materno-fetal.",
    education: [
      { institution: "Instituto Tecnológico de Santo Domingo (INTEC)", title: "Doctora en Medicina" },
      { institution: "Hospital Universitario Maternidad Nuestra Señora de la Altagracia", title: "Fellowship en Medicina materno-fetal" },
    ],
    languages: ["es", "en", "fr"],
    locations: locations.filter((l) => l.doctorId === "doc-5"),
    hours: hours.filter((h) => h.locationId === "loc-6"),
  },
  {
    id: "doc-6",
    name: "Dra. Elena Vargas",
    email: "elena.vargas@example.com",
    gender: "female",
    specialtyId: "spec-dentistry",
    specialtyName: "Dentistry",
    specialtyNameEs: "Odontología",
    subspecialtyId: "sub-orthodontics",
    subspecialtyName: "Orthodontics",
    subspecialtyNameEs: "Ortodoncia",
    photoUrl: "https://i.pravatar.cc/300?u=doctoresrd-doc-6",
    instagramUrl: "https://www.instagram.com/draelenavargas",
    ratingsAvg: 4.85,
    ratingsCount: 98,
    isBoosted: true,
    scheduleFullness: 0.4,
    active: true,
    subscriptionStatus: "active",
    verificationStatus: "none",
    bio: "Odontóloga especializada en ortodoncia y salud oral integral.",
    education: [
      { institution: "Universidad Autónoma de Santo Domingo (UASD)", title: "Doctora en Odontología" },
      { institution: "Universidad Iberoamericana (UNIBE)", title: "Especialidad en Ortodoncia" },
    ],
    languages: ["es", "en", "fr"],
    locations: locations.filter((l) => l.doctorId === "doc-6"),
    hours: hours.filter((h) => h.locationId === "loc-7"),
  },
  {
    // Item 20 demo: signed up but never paid the plan → inactive (hidden from
    // search, "Perfil no disponible" on the public URL, not bookable).
    id: "doc-7",
    name: "Dr. Andrés Batista",
    email: "andres.batista@example.com",
    gender: "male",
    specialtyId: "spec-general",
    specialtyName: "General Practice",
    specialtyNameEs: "Medicina general",
    photoUrl: "https://i.pravatar.cc/300?u=doctoresrd-doc-7",
    ratingsAvg: 0,
    ratingsCount: 0,
    isBoosted: false,
    scheduleFullness: 0,
    active: true,
    subscriptionStatus: "none",
    exequaturNumber: "24680",
    exequaturSpecialtyId: "spec-general",
    verificationStatus: "none",
    bio: "Médico general. Perfil inactivo de demostración: todavía no ha activado su plan.",
    education: [{ institution: "Universidad Autónoma de Santo Domingo (UASD)", title: "Doctor en Medicina" }],
    languages: ["es"],
    locations: [],
    hours: [],
  },
];

/** All reviews (approved and pending moderation). */
export const reviews: Review[] = [];
const demoReviews: Review[] = [
  {
    id: "rev-1",
    doctorId: "doc-1",
    comment: "Excelente atención y explicación clara.",
    patientDisplayName: "Juan P.",
    bookingId: "book-1",
    createdAt: "2026-08-12T15:00:00.000Z",
    tags: ["explica_bien", "recomendado", "puntualidad", "profesional"],
    status: "approved",
  },
  {
    id: "rev-2",
    doctorId: "doc-1",
    comment: "Muy profesional; el consultorio estaba impecable.",
    patientDisplayName: "Carmen L.",
    createdAt: "2026-07-28T11:30:00.000Z",
    tags: ["profesional", "consultorio_limpio", "recomendado", "amable"],
    status: "approved",
  },
  {
    id: "rev-3",
    doctorId: "doc-2",
    comment: "Resolvió mi problema de piel en una visita.",
    patientDisplayName: "Miguel R.",
    createdAt: "2026-09-01T18:00:00.000Z",
    tags: ["explica_bien", "amable"],
    status: "approved",
  },
  {
    id: "rev-4",
    doctorId: "doc-3",
    comment: "Mi hijo se sintió cómodo al instante.",
    patientDisplayName: "Patricia G.",
    createdAt: "2026-08-20T09:15:00.000Z",
    tags: ["amable", "escucha", "trato_cercano"],
    status: "approved",
  },
  // Extra reviews for doc-1 so featured tags (≥5) demo cleanly
  {
    id: "rev-5",
    doctorId: "doc-1",
    comment: "Llegó a tiempo y me escuchó con paciencia.",
    patientDisplayName: "Rosa M.",
    createdAt: "2026-08-05T10:00:00.000Z",
    tags: ["puntualidad", "escucha", "recomendado", "amable"],
    status: "approved",
  },
  {
    id: "rev-6",
    doctorId: "doc-1",
    comment: "Explica todo sin prisa. Lo recomiendo.",
    patientDisplayName: "Luis A.",
    createdAt: "2026-07-15T16:20:00.000Z",
    tags: ["explica_bien", "recomendado", "puntualidad", "profesional"],
    status: "approved",
  },
  {
    id: "rev-7",
    doctorId: "doc-1",
    comment: "Consultorio limpio y trato muy amable.",
    patientDisplayName: "Ana B.",
    createdAt: "2026-06-30T14:10:00.000Z",
    tags: ["consultorio_limpio", "amable", "recomendado", "puntualidad"],
    status: "approved",
  },
  {
    id: "rev-8",
    doctorId: "doc-1",
    comment: "Profesional y puntual en cada visita.",
    patientDisplayName: "Diego S.",
    createdAt: "2026-06-10T12:00:00.000Z",
    tags: ["puntualidad", "profesional", "recomendado", "explica_bien"],
    status: "approved",
  },
  // Pending / rejected mix for doctor moderation demo (doc-1 = Dra. María Fernández)
  {
    id: "rev-9",
    doctorId: "doc-1",
    comment: "Muy buena experiencia, espero que aprueben esta reseña.",
    patientDisplayName: "Elena V.",
    createdAt: "2026-09-18T14:00:00.000Z",
    tags: ["amable", "recomendado"],
    status: "pending",
  },
  {
    id: "rev-10",
    doctorId: "doc-1",
    comment: "La espera fue larga pero al final me atendió bien.",
    patientDisplayName: "Pedro N.",
    createdAt: "2026-09-19T11:00:00.000Z",
    tags: ["escucha"],
    status: "pending",
  },
  {
    id: "rev-11",
    doctorId: "doc-1",
    comment: "No coincidió con mi experiencia; el médico la rechazó.",
    patientDisplayName: "Sofía T.",
    createdAt: "2026-09-10T09:00:00.000Z",
    tags: ["puntualidad"],
    status: "rejected",
  },
  {
    id: "rev-12",
    doctorId: "doc-2",
    comment: "Pendiente de moderación del dermatólogo.",
    patientDisplayName: "Carla M.",
    createdAt: "2026-09-20T16:30:00.000Z",
    tags: ["profesional"],
    status: "pending",
  },
];

/** All bookings. */
export const bookings: Booking[] = [];
const demoBookings: Booking[] = [
  {
    id: "book-1",
    doctorId: "doc-1",
    locationId: "loc-1",
    slotId: "slot-doc-1-loc-1-0",
    patientName: "Juan Pérez",
    phone: "+1-809-555-1001",
    email: "juan.perez@example.com",
    status: "completed",
    start: "2026-08-12T14:00:00.000Z",
    end: "2026-08-12T14:30:00.000Z",
    createdAt: "2026-08-01T10:00:00.000Z",
  },
  {
    id: "book-2",
    doctorId: "doc-1",
    locationId: "loc-1",
    slotId: "slot-doc-1-loc-1-1",
    patientName: "Laura Gómez",
    phone: "+1-809-555-1002",
    email: "laura.gomez@example.com",
    status: "confirmed",
    start: "2026-09-22T15:00:00.000Z",
    end: "2026-09-22T15:30:00.000Z",
    createdAt: "2026-09-15T12:00:00.000Z",
  },
];

if (seedDemoInMemory) {
  doctors.push(...demoDoctors);
  reviews.push(...demoReviews);
  bookings.push(...demoBookings);
}

let idCounter = 100;

/**
 * New entity id. Fake mode keeps the short sequential ids (doc-101, …); database
 * mode uses random ids so they never collide with rows written before a restart.
 */
export function nextId(prefix: string): string {
  if (!seedDemoInMemory) return newEntityId(prefix);
  idCounter += 1;
  return `${prefix}-${idCounter}`;
}


/** Approved reviews, optionally for one doctor. */
export function approvedReviews(doctorId?: string): Review[] {
  return reviews.filter(
    (r) => r.status === "approved" && (doctorId === undefined || r.doctorId === doctorId)
  );
}

/** Recomputes a doctor's approved review count and tag totals. */
export function recountApprovedRatings(doctorId: string): number {
  const count = approvedReviews(doctorId).length;
  const doc = doctors.find((d) => d.id === doctorId);
  if (doc) doc.ratingsCount = count;
  return count;
}

/**
 * Public summary. `preferredLocationId` (e.g. nearest consultorio to the
 * patient) picks which consultorio labels the card; defaults to the primary.
 */
export function toSummary(d: DoctorProfile, preferredLocationId?: string): DoctorSummary {
  const now = new Date();
  const {
    id,
    name,
    email,
    gender,
    specialtyId,
    specialtyName,
    specialtyNameEs,
    subspecialtyId,
    subspecialtyName,
    subspecialtyNameEs,
    photoUrl,
    coverUrl,
    websiteUrl,
    publicationsUrl,
    instagramUrl,
    ratingsAvg,
    ratingsCount,
    isBoosted,
    boostExpiresAt,
    scheduleFullness,
    active,
    subscriptionStatus,
    exequaturNumber,
    exequaturSpecialtyId,
    verificationStatus,
    licenseVerifiedUntil,
    locations,
  } = d;
  return {
    id,
    name,
    email,
    gender,
    specialtyId,
    specialtyName,
    specialtyNameEs,
    subspecialtyId,
    subspecialtyName,
    subspecialtyNameEs,
    // Place comes from the consultorio(s); no doctor-level city.
    locationLabel: doctorLocationLabel(locations, preferredLocationId),
    photoUrl,
    coverUrl,
    websiteUrl,
    publicationsUrl,
    instagramUrl,
    ratingsAvg,
    ratingsCount,
    isBoosted: isBoostActive(isBoosted, boostExpiresAt, now),
    boostExpiresAt: boostExpiresAt ?? null,
    scheduleFullness,
    active,
    subscriptionStatus,
    exequaturNumber,
    exequaturSpecialtyId,
    verificationStatus: verificationStatus ?? "none",
    licenseVerifiedUntil,
  };
}

/**
 * Public profiles (search, profile page, booking) require an active DoctoresRD plan
 * (item 20). A plan whose renewal payment failed stays public during the payment
 * grace period (see planGrace.ts); after that, or once canceled/lapsed, or before
 * the first payment ("none"), the profile is inactive.
 */
type ListingInput = {
  id?: string;
  /** Admin "oculto" flag: never public, whatever the plan / verification. */
  hidden?: boolean;
  subscriptionStatus: string;
  active?: boolean;
  verificationStatus?: string;
  licenseVerifiedUntil?: string | null;
};

/** True when a doctor appears in public search (active, verified, not hidden, subscription in good standing). */
export function isPubliclyListed(d: ListingInput): boolean {
  return isPubliclyListedAt(d, new Date());
}

/** isPubliclyListed at a given instant (single-arg version above is safe for .filter). */
export function isPubliclyListedAt(d: ListingInput, now: Date): boolean {
  if (d.hidden || d.active === false) return false;
  // Free plan (services/freeMode.ts): everyone has a plan; public once an admin
  // approved the exequátur (and it hasn't lapsed).
  if (isFreeMode()) return isVerificationCurrent(d, now);
  if (!isVerificationCurrent(d, now)) return false;
  return hasPaidPlanAt(d, now);
}

/** Payment entitlement is separate from public visibility and verification. */
export function hasPaidPlanAt(d: ListingInput, now: Date): boolean {
  if (d.subscriptionStatus === "active") return true;
  if (d.subscriptionStatus === "past_due" && d.id) return isInPaymentGrace(d.id, now);
  return false;
}

/** Finds a doctor profile by id. */
export function getDoctor(id: string): DoctorProfile | undefined {
  return doctors.find((d) => d.id === id);
}

/** A doctor's practice locations. */
export function getLocationsForDoctor(doctorId: string): PracticeLocation[] {
  const doc = getDoctor(doctorId);
  return doc?.locations ?? [];
}

/** Haversine distance in km (mean Earth radius 6371.0088 km). */
export function distanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371.0088;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

