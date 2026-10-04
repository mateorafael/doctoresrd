/** EMR phase 1 API calls (patients, pharmacies, laboratories, Buscar Paciente). */
import { request } from "./client";
import type {
  AccountAuthResponse,
  FacilityBillingStatus,
  FacilityKind,
  FacilitySelf,
  PatientLookupHistoryItem,
  PatientLookupResult,
  PatientSelf,
} from "../utils/emr";

const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

export type FacilityMe = FacilitySelf & { billing: FacilityBillingStatus };
export type FacilityCheckoutResult =
  | { mode: "fake"; status: FacilityBillingStatus; message: string }
  | { mode: "stripe"; checkoutUrl: string; sessionId: string };

export const emrApi = {
  patientRegister: (body: {
    email: string;
    cedula: string;
    password: string;
    name: string;
    phone?: string;
    birthDate?: string;
  }) => request<AccountAuthResponse>("/auth/patient/register", post(body)),

  patientLogin: (email: string, password: string) =>
    request<AccountAuthResponse>("/auth/patient/login", post({ email, password })),

  facilityRegister: (
    kind: FacilityKind,
    body: { email: string; password: string; name: string; address: string; city?: string; phone: string; rnc?: string; licenseNumber?: string }
  ) => request<AccountAuthResponse>(`/auth/${kind}/register`, post(body)),

  facilityLogin: (kind: FacilityKind, email: string, password: string) =>
    request<AccountAuthResponse>(`/auth/${kind}/login`, post({ email, password })),

  accountPasswordReset: (role: "patient" | FacilityKind, token: string, password: string) =>
    request<{ ok: true }>(`/auth/${role}/password-reset`, post({ token, password })),

  patientMe: (token: string) => request<PatientSelf>("/patients/me", {}, token),
  patientUpdate: (token: string, body: { phone: string | null }) =>
    request<PatientSelf>("/patients/me", { method: "PATCH", body: JSON.stringify(body) }, token),
  patientPhoto: (token: string, dataBase64: string) =>
    request<{ photoUrl: string }>("/patients/me/photo", post({ dataBase64 }), token),

  facilityMe: (token: string) => request<FacilityMe>("/facilities/me", {}, token),
  facilityPhoto: (token: string, dataBase64: string) =>
    request<{ photoUrl: string }>("/facilities/me/photo", post({ dataBase64 }), token),
  facilityCheckout: (token: string, returnPath: string) =>
    request<FacilityCheckoutResult>(
      "/facilities/me/billing/checkout",
      post({
        successUrl: `${window.location.origin}${returnPath}?billing=success`,
        cancelUrl: `${window.location.origin}${returnPath}?billing=cancel`,
      }),
      token
    ),

  lookupPatient: (token: string, query: { cedula: string } | { patientId: string }) =>
    request<PatientLookupResult>("/patients/lookup", post(query), token),
  lookupHistory: (token: string) => request<PatientLookupHistoryItem[]>("/patients/lookup/history", {}, token),
};

/** File → base64 (no data: prefix), for photo uploads. */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^;]+;base64,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
