/**
 * Booking cancellation rules (who may cancel, until when) and the reason text.
 */
import type { Booking } from "@doctoresrd/shared";

type CancelBookingErrorCode =
  | "BOOKING_NOT_FOUND"
  | "FORBIDDEN"
  | "ALREADY_CANCELLED"
  | "BOOKING_NOT_CANCELLABLE";

const MAX_CANCELLATION_REASON_LENGTH = 1000;

/** Store interface so the fake in-memory store and Prisma can share the path. */
export interface CancellationStore {
  findBooking(bookingId: string): Booking | undefined;
  /** Persist status / cancelledAt / cancellationReason. */
  saveBooking(booking: Booking): Booking;
  /** Put the slot back to "open" so patients can book it again. */
  freeSlot(booking: Booking): void;
}

type CancelBookingInput = {
  bookingId: string;
  /** Authenticated doctor (JWT sub). */
  doctorId?: string;
  /** Or: authenticated patient who made the booking while logged in. */
  patientId?: string;
  reason?: unknown;
  now?: Date;
};

type CancelBookingResult =
  | { ok: true; booking: Booking }
  | { ok: false; code: CancelBookingErrorCode; error: string; status: number };

/** Trimmed reason up to the max length. */
function normalizeCancellationReason(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, MAX_CANCELLATION_REASON_LENGTH);
}

/**
 * Doctor-initiated cancellation. Only the owning doctor may cancel; the
 * booking is kept (status "cancelled") and its slot is freed.
 */
export function cancelBooking(
  store: CancellationStore,
  input: CancelBookingInput
): CancelBookingResult {
  const booking = store.findBooking(input.bookingId);
  if (!booking) {
    return { ok: false, code: "BOOKING_NOT_FOUND", error: "Booking not found", status: 404 };
  }
  const byPatient = Boolean(input.patientId) && !input.doctorId;
  if (byPatient ? booking.patientId !== input.patientId : !input.doctorId || booking.doctorId !== input.doctorId) {
    return {
      ok: false,
      code: "FORBIDDEN",
      error: byPatient ? "Esta cita no es tuya." : "Solo el médico de esta cita puede cancelarla.",
      status: 403,
    };
  }
  if (booking.status === "cancelled") {
    return {
      ok: false,
      code: "ALREADY_CANCELLED",
      error: "Esta cita ya fue cancelada.",
      status: 409,
    };
  }
  const now = input.now ?? new Date();
  if (booking.status === "completed" || new Date(booking.start) <= now) {
    return {
      ok: false,
      code: "BOOKING_NOT_CANCELLABLE",
      error: "Solo se pueden cancelar citas futuras.",
      status: 409,
    };
  }

  const reason = normalizeCancellationReason(input.reason);
  const updated: Booking = {
    ...booking,
    status: "cancelled",
    cancelledAt: now.toISOString(),
    cancelledBy: byPatient ? "patient" : "doctor",
    ...(reason ? { cancellationReason: reason } : {}),
  };
  store.saveBooking(updated);
  store.freeSlot(updated);
  return { ok: true, booking: updated };
}
