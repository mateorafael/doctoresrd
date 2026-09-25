import {
  scheduleBlockCovers,
  scheduleBlockEndsAt,
  type Booking,
  type ScheduleBlock,
} from "@doctoresrd/shared";

/** Dominican Republic (UTC-4, no DST) — used for "today" checks. */
export const BLOCK_TIME_ZONE = "America/Santo_Domingo";

/** Store interface so the fake in-memory store and Prisma can share the path. */
export interface ScheduleBlockStore {
  listBlocks(doctorId: string): ScheduleBlock[];
  createBlock(block: ScheduleBlock): ScheduleBlock;
  /** Returns the removed block, or undefined when not found / not owned. */
  deleteBlock(doctorId: string, blockId: string): ScheduleBlock | undefined;
  nextBlockId(): string;
}

/** Today's date (YYYY-MM-DD) in the Dominican Republic. */
export function todayInDr(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: BLOCK_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Bookings that still hold a patient's time (can conflict with a block). */
export function isActiveBooking(b: Pick<Booking, "status">): boolean {
  return b.status === "confirmed" || b.status === "pending";
}

type BlockShape = Pick<
  ScheduleBlock,
  "locationId" | "startDate" | "endDate" | "allDay" | "startTime" | "endTime"
> & { doctorId: string };

/**
 * Upcoming active bookings of this doctor that fall inside the block.
 * These are never deleted automatically — the doctor keeps or cancels them.
 */
export function findBlockConflicts(
  block: BlockShape,
  bookings: Booking[],
  now: Date = new Date()
): Booking[] {
  return bookings
    .filter(
      (b) =>
        b.doctorId === block.doctorId &&
        isActiveBooking(b) &&
        new Date(b.start).getTime() > now.getTime() &&
        scheduleBlockCovers(block, b)
    )
    .sort((a, b) => a.start.localeCompare(b.start));
}

/** Blocks that have not fully ended yet, soonest first. */
export function upcomingBlocks(blocks: ScheduleBlock[], now: Date = new Date()): ScheduleBlock[] {
  return blocks
    .filter((b) => scheduleBlockEndsAt(b) > now.getTime())
    .sort(
      (a, b) =>
        a.startDate.localeCompare(b.startDate) ||
        String(a.startTime ?? "").localeCompare(String(b.startTime ?? ""))
    );
}
