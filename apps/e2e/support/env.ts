/**
 * Where the local stack under test lives. Defaults are unusual ports so a dev
 * server on 3001 / 5173 is never reused by mistake; override with env vars.
 */
export const API_PORT = Number(process.env.E2E_API_PORT || 4311);
export const WEB_PORT = Number(process.env.E2E_WEB_PORT || 4312);
export const API_URL = `http://127.0.0.1:${API_PORT}`;
export const WEB_URL = `http://127.0.0.1:${WEB_PORT}`;

/** Demo credentials of the in-memory (fake) data set — never production secrets. */
export const DEMO_PASSWORD = "password123";
export const ADMIN_USER = "admin";
export const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || "ColegioDuarte1!";

export const DOCTORS = {
  maria: { id: "doc-1", name: "Dra. María Fernández", email: "maria.fernandez@example.com" },
  luis: { id: "doc-2", name: "Dr. Luis Cabrera", email: "luis.cabrera@example.com" },
  ana: { id: "doc-3", name: "Dra. Ana Rodríguez", email: "ana.rodriguez@example.com" },
  carlos: { id: "doc-4", name: "Dr. Carlos Pérez", email: "carlos.perez@example.com" },
  sofia: { id: "doc-5", name: "Dra. Sofía Méndez", email: "sofia.mendez@example.com" },
  elena: { id: "doc-6", name: "Dra. Elena Vargas", email: "elena.vargas@example.com" },
  andres: { id: "doc-7", name: "Dr. Andrés Batista", email: "andres.batista@example.com" },
} as const;

/** Public (plan active) demo doctors, and the ones that must never show in search. */
export const ACTIVE_DEMO_DOCTORS = [DOCTORS.maria, DOCTORS.luis, DOCTORS.ana, DOCTORS.elena];
export const HIDDEN_DEMO_DOCTORS = [DOCTORS.andres, DOCTORS.sofia, DOCTORS.carlos];
