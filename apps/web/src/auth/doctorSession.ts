/** Doctor JWT session helpers shared by Layout + DoctorAreaPage. */
export const DOCTOR_TOKEN_KEY = "doctoresrd-doctor-token";
export const DOCTOR_SUMMARY_KEY = "doctoresrd-doctor";
export const DOCTOR_AUTH_EVENT = "doctoresrd-doctor-auth";

export function getDoctorToken(): string | null {
  try {
    return localStorage.getItem(DOCTOR_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function isDoctorLoggedIn(): boolean {
  return Boolean(getDoctorToken());
}

export function notifyDoctorAuthChanged(): void {
  try {
    window.dispatchEvent(new Event(DOCTOR_AUTH_EVENT));
  } catch {
    /* ignore */
  }
}

export function clearDoctorSession(): void {
  try {
    localStorage.removeItem(DOCTOR_TOKEN_KEY);
    localStorage.removeItem(DOCTOR_SUMMARY_KEY);
    localStorage.removeItem("doctoresrd-session-sub");
  } catch {
    /* ignore */
  }
  notifyDoctorAuthChanged();
}
