/**
 * "Reportar un problema" categories and limits for the web app.
 *
 * Single source of truth: packages/shared/src/problemReports.ts (shared with the API, so the
 * browser and the server always apply the same rules). Imported as source so the
 * Vite build does not need a prebuilt @doctoresrd/shared. This file used to be a
 * byte-identical copy; it is now a plain re-export.
 */
export * from "../../../../packages/shared/src/problemReports";
