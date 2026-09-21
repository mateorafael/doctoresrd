/**
 * In-memory billing / PaymentEvent store (Step 12).
 * Mirrors Prisma PaymentEvent + Doctor.boostEnabled / subscription flags for later.
 */
import { nextId } from "./fake";

export type PaymentEventRecord = {
  id: string;
  doctorId: string | null;
  stripeEventId: string | null;
  type: string;
  payload: unknown;
  createdAt: string;
};

/** In-memory PaymentEvent log (Prisma PaymentEvent later). */
export const paymentEvents: PaymentEventRecord[] = [];

export function logPaymentEvent(input: {
  doctorId?: string | null;
  stripeEventId?: string | null;
  type: string;
  payload?: unknown;
}): PaymentEventRecord {
  const row: PaymentEventRecord = {
    id: nextId("pay"),
    doctorId: input.doctorId ?? null,
    stripeEventId: input.stripeEventId ?? null,
    type: input.type,
    payload: input.payload ?? null,
    createdAt: new Date().toISOString(),
  };
  paymentEvents.push(row);
  console.log("[billing] PaymentEvent", JSON.stringify(row));
  return row;
}
