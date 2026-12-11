/**
 * Display labels derived from consultorio (practice location) data.
 *
 * Single source of truth: packages/shared/src/locationLabels.ts (shared with the API).
 * Imported as source so the Vite build does not need a prebuilt @doctoresrd/shared.
 * This file used to be a byte-identical copy; it is now a plain re-export.
 */
export * from "../../../../packages/shared/src/locationLabels";
