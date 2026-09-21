import type {
  Booking,
  DoctorProfile,
  DoctorSummary,
  PracticeLocation,
  Review,
  Slot,
  Specialty,
  WeeklyHours,
} from "@doctoresrd/shared";

export const specialties: Specialty[] = [
  {
    id: "spec-cardiology",
    name: "Cardiology",
    nameEs: "Cardiología",
    subspecialties: [
      {
        id: "sub-interventional",
        specialtyId: "spec-cardiology",
        name: "Interventional Cardiology",
        nameEs: "Cardiología intervencionista",
      },
      {
        id: "sub-electrophysiology",
        specialtyId: "spec-cardiology",
        name: "Electrophysiology",
        nameEs: "Electrofisiología",
      },
    ],
  },
  {
    id: "spec-dermatology",
    name: "Dermatology",
    nameEs: "Dermatología",
    subspecialties: [
      {
        id: "sub-cosmetic-derm",
        specialtyId: "spec-dermatology",
        name: "Cosmetic Dermatology",
        nameEs: "Dermatología cosmética",
      },
    ],
  },
  {
    id: "spec-pediatrics",
    name: "Pediatrics",
    nameEs: "Pediatría",
    subspecialties: [
      {
        id: "sub-neonatology",
        specialtyId: "spec-pediatrics",
        name: "Neonatology",
        nameEs: "Neonatología",
      },
    ],
  },
  {
    id: "spec-general",
    name: "General Practice",
    nameEs: "Medicina general",
    subspecialties: [],
  },
  {
    id: "spec-obgyn",
    name: "Obstetrics & Gynecology",
    nameEs: "Ginecología y obstetricia",
    subspecialties: [
      {
        id: "sub-maternal-fetal",
        specialtyId: "spec-obgyn",
        name: "Maternal-Fetal Medicine",
        nameEs: "Medicina materno-fetal",
      },
    ],
  },
];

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
    address: "Calle Piantini 45",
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
    address: "Calle Duarte 12",
    city: "La Romana",
    lat: 18.4273,
    lng: -68.9728,
    phone: "+1-809-555-0401",
  },
  {
    id: "loc-6",
    doctorId: "doc-5",
    name: "Gineco Salud",
    address: "Av. Independencia 500",
    city: "Santo Domingo",
    lat: 18.455,
    lng: -69.931,
    phone: "+1-809-555-0501",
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
];

export const doctors: DoctorProfile[] = [
  {
    id: "doc-1",
    name: "Dra. María Fernández",
    email: "maria.fernandez@example.com",
    gender: "female",
    specialtyId: "spec-cardiology",
    specialtyName: "Cardiology",
    subspecialtyId: "sub-interventional",
    subspecialtyName: "Interventional Cardiology",
    city: "Santo Domingo",
    photoUrl: "https://example.com/photos/doc-1.jpg",
    ratingsAvg: 4.8,
    ratingsCount: 124,
    isBoosted: true,
    scheduleFullness: 0.72,
    active: true,
    subscriptionStatus: "active",
    bio: "Cardióloga intervencionista con 15 años de experiencia en Santo Domingo.",
    education: ["MD Universidad Autónoma de Santo Domingo", "Fellowship Mount Sinai"],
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
    subspecialtyId: "sub-cosmetic-derm",
    subspecialtyName: "Cosmetic Dermatology",
    city: "Santiago",
    photoUrl: "https://example.com/photos/doc-2.jpg",
    ratingsAvg: 4.6,
    ratingsCount: 89,
    isBoosted: true,
    scheduleFullness: 0.45,
    active: true,
    subscriptionStatus: "active",
    bio: "Especialista en dermatología clínica y cosmética.",
    education: ["MD PUCMM", "Residency Hospital Regional"],
    languages: ["es"],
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
    subspecialtyId: "sub-neonatology",
    subspecialtyName: "Neonatology",
    city: "Santo Domingo Este",
    photoUrl: "https://example.com/photos/doc-3.jpg",
    ratingsAvg: 4.9,
    ratingsCount: 210,
    isBoosted: false,
    scheduleFullness: 0.88,
    active: true,
    subscriptionStatus: "active",
    bio: "Pediatra neonatóloga enfocada en cuidado integral infantil.",
    education: ["MD UNPHU", "Neonatology Fellowship"],
    languages: ["es", "en"],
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
    city: "La Romana",
    photoUrl: "https://example.com/photos/doc-4.jpg",
    ratingsAvg: 4.2,
    ratingsCount: 56,
    isBoosted: false,
    scheduleFullness: 0.3,
    active: true,
    subscriptionStatus: "past_due",
    bio: "Médico general para consultas de atención primaria.",
    education: ["MD UASD"],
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
    subspecialtyId: "sub-maternal-fetal",
    subspecialtyName: "Maternal-Fetal Medicine",
    city: "Santo Domingo",
    photoUrl: "https://example.com/photos/doc-5.jpg",
    ratingsAvg: 4.7,
    ratingsCount: 167,
    isBoosted: false,
    scheduleFullness: 0.55,
    active: false,
    subscriptionStatus: "canceled",
    bio: "Ginecóloga especialista en medicina materno-fetal.",
    education: ["MD INTEC", "MFM Fellowship"],
    languages: ["es", "en", "fr"],
    locations: locations.filter((l) => l.doctorId === "doc-5"),
    hours: hours.filter((h) => h.locationId === "loc-6"),
  },
];

export const reviews: Review[] = [
  {
    id: "rev-1",
    doctorId: "doc-1",
    stars: 5,
    comment: "Excelente atención y explicación clara.",
    patientDisplayName: "Juan P.",
    bookingId: "book-1",
    createdAt: "2026-08-12T15:00:00.000Z",
  },
  {
    id: "rev-2",
    doctorId: "doc-1",
    stars: 4,
    comment: "Muy profesional, la espera fue un poco larga.",
    patientDisplayName: "Carmen L.",
    createdAt: "2026-07-28T11:30:00.000Z",
  },
  {
    id: "rev-3",
    doctorId: "doc-2",
    stars: 5,
    comment: "Resolvió mi problema de piel en una visita.",
    patientDisplayName: "Miguel R.",
    createdAt: "2026-09-01T18:00:00.000Z",
  },
  {
    id: "rev-4",
    doctorId: "doc-3",
    stars: 5,
    comment: "Mi hijo se sintió cómodo al instante.",
    patientDisplayName: "Patricia G.",
    createdAt: "2026-08-20T09:15:00.000Z",
  },
];

export const bookings: Booking[] = [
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

let idCounter = 100;

export function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${idCounter}`;
}

export function toSummary(d: DoctorProfile): DoctorSummary {
  const {
    id,
    name,
    email,
    gender,
    specialtyId,
    specialtyName,
    subspecialtyId,
    subspecialtyName,
    city,
    photoUrl,
    ratingsAvg,
    ratingsCount,
    isBoosted,
    scheduleFullness,
    active,
    subscriptionStatus,
  } = d;
  return {
    id,
    name,
    email,
    gender,
    specialtyId,
    specialtyName,
    subspecialtyId,
    subspecialtyName,
    city,
    photoUrl,
    ratingsAvg,
    ratingsCount,
    isBoosted,
    scheduleFullness,
    active,
    subscriptionStatus,
  };
}

export function getDoctor(id: string): DoctorProfile | undefined {
  return doctors.find((d) => d.id === id);
}

export function getLocationsForDoctor(doctorId: string): PracticeLocation[] {
  const doc = getDoctor(doctorId);
  return doc?.locations ?? [];
}

/** Haversine distance in miles. */
export function distanceMiles(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 3958.8;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function generateSlots(
  doctorId: string,
  locationId: string | undefined,
  fromIso: string | undefined,
  toIso: string | undefined
): Slot[] {
  const doc = getDoctor(doctorId);
  if (!doc) return [];

  const locs = locationId
    ? doc.locations.filter((l) => l.id === locationId)
    : doc.locations;
  if (locs.length === 0) return [];

  const from = fromIso ? new Date(fromIso) : new Date();
  const to = toIso
    ? new Date(toIso)
    : new Date(from.getTime() + 7 * 24 * 60 * 60 * 1000);

  const slots: Slot[] = [];
  let slotIndex = 0;

  for (const loc of locs) {
    const locHours = doc.hours.filter((h) => h.locationId === loc.id);
    const cursor = new Date(from);
    cursor.setUTCHours(0, 0, 0, 0);

    while (cursor <= to) {
      const dow = cursor.getUTCDay();
      const dayHours = locHours.filter((h) => h.dayOfWeek === dow);

      for (const wh of dayHours) {
        const [openH, openM] = wh.openTime.split(":").map(Number);
        const [closeH, closeM] = wh.closeTime.split(":").map(Number);
        const open = new Date(cursor);
        open.setUTCHours(openH, openM, 0, 0);
        const close = new Date(cursor);
        close.setUTCHours(closeH, closeM, 0, 0);

        for (
          let t = open.getTime();
          t + 30 * 60 * 1000 <= close.getTime();
          t += 30 * 60 * 1000
        ) {
          const start = new Date(t);
          const end = new Date(t + 30 * 60 * 1000);
          if (start < from || end > to) continue;
          // Fake: every 3rd slot booked
          const available = slotIndex % 3 !== 0;
          slots.push({
            id: `slot-${doctorId}-${loc.id}-${slotIndex}`,
            doctorId,
            locationId: loc.id,
            start: start.toISOString(),
            end: end.toISOString(),
            available,
          });
          slotIndex += 1;
        }
      }

      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
  }

  return slots.filter((s) => s.available);
}

export function fakeToken(prefix: string): string {
  return `fake-${prefix}-token-${Date.now()}`;
}
