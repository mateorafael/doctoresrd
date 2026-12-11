/**
 * Creates bookings: validates the slot, the patient data (cédula) and conflicts.
 */
import type {
  Booking,
  BookingErrorCode,
  SlotRecord,
} from "@doctoresrd/shared";

type CreateBookingInput = {
  doctorId: string;
  slotId: string;
  patientName?: string;
  phone?: string;
  email?: string;
  /** Logged-in patient account making the booking ("Mis citas"). */
  patientId?: string;
  /** Cédula, digits only (validated by the route). */
  cedula?: string;
  cedulaIsGuardian?: boolean;
  /** Test hook: current time in ms (defaults to Date.now()). */
  now?: number;
};

type BookingSuccess = {
  ok: true;
  booking: Booking;
  slot: SlotRecord;
};

type BookingFailure = {
  ok: false;
  code: BookingErrorCode;
  error: string;
  status: number;
};

type BookingResult = BookingSuccess | BookingFailure;

/**
 * Store interface so fake in-memory and Prisma can plug the same booking path.
 */
export interface BookingStore {
  findSlot(slotId: string): SlotRecord | undefined;
  markSlotBooked(slotId: string): SlotRecord | undefined;
  /** True when the doctor has blocked this time (optional for older stores). */
  isSlotBlocked?(slot: SlotRecord): boolean;
  createBooking(booking: Booking): Booking;
  nextBookingId(): string;
}

/** Required patient fields that are missing. */
function missingPatientFields(
  input: CreateBookingInput
): string[] {
  const missing: string[] = [];
  if (!input.patientName || !String(input.patientName).trim()) {
    missing.push("patientName");
  }
  if (!input.phone || !String(input.phone).trim()) missing.push("phone");
  if (!input.email || !String(input.email).trim()) missing.push("email");
  return missing;
}

/**
 * Guest booking with clear failure paths.
 * On success: mark slot booked + create booking.
 */
export function createBooking(
  store: BookingStore,
  input: CreateBookingInput
): BookingResult {
  if (!input.doctorId || !String(input.doctorId).trim()) {
    return {
      ok: false,
      code: "DOCTOR_NOT_FOUND",
      error: "doctorId is required",
      status: 400,
    };
  }

  const missing = missingPatientFields(input);
  if (missing.length > 0 || !input.slotId) {
    const fields = [
      ...(!input.slotId ? ["slotId"] : []),
      ...missing,
    ];
    return {
      ok: false,
      code: "MISSING_PATIENT_FIELDS",
      error: `Missing required fields: ${fields.join(", ")}`,
      status: 400,
    };
  }

  const slot = store.findSlot(String(input.slotId));
  if (!slot) {
    return {
      ok: false,
      code: "SLOT_NOT_FOUND",
      error: "Slot not found",
      status: 404,
    };
  }

  if (slot.doctorId !== String(input.doctorId)) {
    return {
      ok: false,
      code: "SLOT_NOT_FOUND",
      error: "Slot not found for this doctor",
      status: 404,
    };
  }

  if (slot.status === "booked") {
    return {
      ok: false,
      code: "SLOT_ALREADY_BOOKED",
      error: "Slot already booked",
      status: 409,
    };
  }

  if (slot.status !== "open") {
    return {
      ok: false,
      code: "SLOT_NOT_OPEN",
      error: `Slot is not open (status: ${slot.status})`,
      status: 409,
    };
  }

  // Past slots (already started) can never be booked.
  const startMs = Date.parse(String(slot.start));
  if (Number.isFinite(startMs) && startMs <= (input.now ?? Date.now())) {
    return {
      ok: false,
      code: "SLOT_IN_PAST",
      error: "Este horario ya pasó. Elige otro horario.",
      status: 409,
    };
  }

  if (store.isSlotBlocked?.(slot)) {
    return {
      ok: false,
      code: "SLOT_BLOCKED",
      error: "Este horario no está disponible.",
      status: 409,
    };
  }

  const marked = store.markSlotBooked(slot.id);
  if (!marked || marked.status !== "booked") {
    return {
      ok: false,
      code: "SLOT_ALREADY_BOOKED",
      error: "Slot already booked",
      status: 409,
    };
  }

  const now = new Date().toISOString();
  const booking: Booking = {
    id: store.nextBookingId(),
    doctorId: String(input.doctorId),
    locationId: marked.locationId,
    slotId: marked.id,
    patientName: String(input.patientName).trim(),
    phone: String(input.phone).trim(),
    email: String(input.email).trim(),
    status: "confirmed",
    start: marked.start,
    end: marked.end,
    createdAt: now,
    ...(input.patientId ? { patientId: input.patientId } : {}),
    ...(input.cedula ? { cedula: input.cedula, ...(input.cedulaIsGuardian ? { cedulaIsGuardian: true } : {}) } : {}),
  };

  store.createBooking(booking);
  return { ok: true, booking, slot: marked };
}
