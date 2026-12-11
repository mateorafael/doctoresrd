/**
 * In-memory store of doctor schedule blocks ("Bloquear horario").
 */
import { findCoveringBlock, type ScheduleBlock } from "@doctoresrd/shared";
import type { ScheduleBlockStore } from "../services/scheduleBlocks";
import { nextId } from "./fake";

/** In-memory schedule blocks for the fake layer (USE_FAKE_DATA=true). */
export const scheduleBlocks: ScheduleBlock[] = [];

/** Mutable list of one doctor's blocks. */
function blocksForDoctor(doctorId: string): ScheduleBlock[] {
  return scheduleBlocks.filter((b) => b.doctorId === doctorId);
}

/** The block hiding this slot from patients, if any. */
export function blockCoveringSlot(slot: {
  doctorId: string;
  locationId: string;
  start: string;
  end: string;
}): ScheduleBlock | undefined {
  return findCoveringBlock(blocksForDoctor(slot.doctorId), slot);
}

/** Remove blocks scoped to a deleted consultorio. */
export function deleteBlocksForLocation(doctorId: string, locationId: string): number {
  let n = 0;
  for (let i = scheduleBlocks.length - 1; i >= 0; i--) {
    const b = scheduleBlocks[i]!;
    if (b.doctorId === doctorId && b.locationId === locationId) {
      scheduleBlocks.splice(i, 1);
      n += 1;
    }
  }
  return n;
}

/** Test hook. */
export function resetScheduleBlocksForTests(): void {
  scheduleBlocks.length = 0;
}

/** ScheduleBlockStore backed by memory (persisted by the data backend). */
export const fakeScheduleBlockStore: ScheduleBlockStore = {
  listBlocks(doctorId) {
    return blocksForDoctor(doctorId);
  },
  createBlock(block) {
    scheduleBlocks.push(block);
    return block;
  },
  deleteBlock(doctorId, blockId) {
    const idx = scheduleBlocks.findIndex((b) => b.id === blockId && b.doctorId === doctorId);
    if (idx < 0) return undefined;
    const [removed] = scheduleBlocks.splice(idx, 1);
    return removed;
  },
  nextBlockId() {
    return nextId("block");
  },
};
