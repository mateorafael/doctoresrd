import { Router, type Request, type Response } from "express";
import {
  validateScheduleBlockInput,
  type Booking,
  type ScheduleBlock,
} from "@doctoresrd/shared";
import { bookings, getDoctor } from "../data/fake";
import { fakeScheduleBlockStore } from "../data/blockStore";
import { refreshScheduleFullness } from "../data/slotStore";
import { requireDoctorAuth } from "../middleware/auth";
import { cancelBooking } from "../services/bookingCancellation";
import {
  findBlockConflicts,
  todayInDr,
  upcomingBlocks,
  type ScheduleBlockStore,
} from "../services/scheduleBlocks";
import {
  getCancellationStore,
  notifyBookingCancelled,
  type CancellationNotice,
} from "./bookingCancel";

let store: ScheduleBlockStore = fakeScheduleBlockStore;
let bookingSource: () => Booking[] = () => bookings;

/** Test hooks: swap the block store / booking source. */
export function setScheduleBlockStoreForTests(next: ScheduleBlockStore | null): void {
  store = next ?? fakeScheduleBlockStore;
}
export function setBlockBookingSourceForTests(next: (() => Booking[]) | null): void {
  bookingSource = next ?? (() => bookings);
}

/** Block + the active bookings the doctor chose to keep inside it. */
export type ScheduleBlockView = ScheduleBlock & { bookingsInside: Booking[] };

export type CreateBlockResponse = {
  block: ScheduleBlockView;
  cancelled: Array<{ booking: Booking } & CancellationNotice>;
  kept: Booking[];
  /** Bookings the doctor asked to cancel that could not be (e.g. already cancelled). */
  cancelFailed: Array<{ bookingId: string; code: string; error: string }>;
};

function toView(block: ScheduleBlock, now: Date): ScheduleBlockView {
  return { ...block, bookingsInside: findBlockConflicts(block, bookingSource(), now) };
}

function validate(req: Request, res: Response) {
  const doctorId = req.auth!.sub;
  const doc = getDoctor(doctorId);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return null;
  }
  const result = validateScheduleBlockInput(req.body, {
    locationIds: doc.locations.map((l) => l.id),
    today: todayInDr(),
  });
  if (!result.ok) {
    res
      .status(result.code === "LOCATION_NOT_FOUND" ? 404 : 400)
      .json({ error: result.error, code: result.code });
    return null;
  }
  return { doctorId, input: result.value };
}

export const scheduleBlocksRouter = Router();

/** GET /doctors/me/blocks — upcoming blocks (?all=1 includes past). */
scheduleBlocksRouter.get("/me/blocks", requireDoctorAuth, (req, res) => {
  const now = new Date();
  const all = store.listBlocks(req.auth!.sub);
  const list = req.query.all === "1" ? all : upcomingBlocks(all, now);
  res.json(list.map((b) => toView(b, now)));
});

/**
 * POST /doctors/me/blocks/preview — validate and list upcoming bookings that
 * fall inside the proposed block, without saving anything.
 */
scheduleBlocksRouter.post("/me/blocks/preview", requireDoctorAuth, (req, res) => {
  const v = validate(req, res);
  if (!v) return;
  const conflicts = findBlockConflicts({ ...v.input, doctorId: v.doctorId }, bookingSource());
  res.json({ block: { ...v.input, doctorId: v.doctorId }, conflicts });
});

/**
 * POST /doctors/me/blocks
 * Body: { startDate, endDate, allDay, startTime?, endTime?, locationId?, note?,
 *         acknowledgeConflicts?: boolean, cancelBookingIds?: string[],
 *         cancellationReason?: string }
 *
 * Existing bookings inside the block are never removed silently: if there are
 * any and `acknowledgeConflicts` is not true, responds 409 BLOCK_HAS_CONFLICTS
 * with the list. Bookings in `cancelBookingIds` are cancelled through the same
 * path as "Cancelar cita" (patient email when mail is configured); the rest
 * are kept.
 */
async function createBlockHandler(req: Request, res: Response): Promise<void> {
  const v = validate(req, res);
  if (!v) return;
  const { doctorId, input } = v;
  const now = new Date();
  const conflicts = findBlockConflicts({ ...input, doctorId }, bookingSource(), now);

  if (conflicts.length > 0 && req.body?.acknowledgeConflicts !== true) {
    res.status(409).json({
      error:
        "Hay citas confirmadas dentro de este bloqueo. Elige si mantenerlas o cancelarlas.",
      code: "BLOCK_HAS_CONFLICTS",
      conflicts,
    });
    return;
  }

  const block = store.createBlock({
    id: store.nextBlockId(),
    doctorId,
    ...input,
    createdAt: now.toISOString(),
  });

  const requested = new Set(
    Array.isArray(req.body?.cancelBookingIds)
      ? (req.body.cancelBookingIds as unknown[]).map((x) => String(x))
      : []
  );
  const cancelled: CreateBlockResponse["cancelled"] = [];
  const cancelFailed: CreateBlockResponse["cancelFailed"] = [];
  const cancelStore = getCancellationStore();

  for (const b of conflicts) {
    if (!requested.has(b.id)) continue;
    const result = cancelBooking(cancelStore, {
      bookingId: b.id,
      doctorId,
      reason: req.body?.cancellationReason,
      now,
    });
    if (!result.ok) {
      cancelFailed.push({ bookingId: b.id, code: result.code, error: result.error });
      continue;
    }
    const notice = await notifyBookingCancelled(result.booking);
    cancelled.push({ booking: result.booking, ...notice });
  }

  const cancelledIds = new Set(cancelled.map((c) => c.booking.id));
  const kept = conflicts.filter((b) => !cancelledIds.has(b.id));
  refreshScheduleFullness();

  const body: CreateBlockResponse = {
    block: toView(block, now),
    cancelled,
    kept,
    cancelFailed,
  };
  res.status(201).json(body);
}

scheduleBlocksRouter.post("/me/blocks", requireDoctorAuth, (req, res) => {
  void createBlockHandler(req, res).catch(() => {
    if (!res.headersSent) {
      res.status(500).json({ error: "No se pudo bloquear el horario", code: "BLOCK_ERROR" });
    }
  });
});

/** DELETE /doctors/me/blocks/:id — unblock; open slots become bookable again. */
scheduleBlocksRouter.delete("/me/blocks/:id", requireDoctorAuth, (req, res) => {
  const removed = store.deleteBlock(req.auth!.sub, String(req.params.id));
  if (!removed) {
    res.status(404).json({ error: "Bloqueo no encontrado", code: "BLOCK_NOT_FOUND" });
    return;
  }
  refreshScheduleFullness();
  res.json({ ok: true, id: removed.id });
});
