/**
 * DEMO_MODE (build time): VITE_DEMO_MODE=1 marks the isolated demo copy
 * (demo.doctoresrd.com). The UI stays identical to production; the only visible
 * difference is a tiny, low-contrast marker in the footer. Default OFF.
 */
export function readDemoMode(raw: unknown): boolean {
  const v = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return ["1", "true", "on", "yes"].includes(v);
}

/** Whether this is the demo site. */
export const DEMO_MODE: boolean = readDemoMode(
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_DEMO_MODE
);
