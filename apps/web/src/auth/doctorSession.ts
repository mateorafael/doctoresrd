/** Doctor JWT session helpers shared by Layout + DoctorAreaPage. */
export const DOCTOR_TOKEN_KEY = "doctoresrd-doctor-token";
/** Storage key of the doctor summary. */
export const DOCTOR_SUMMARY_KEY = "doctoresrd-doctor";
/** Event fired when doctor login changes. */
export const DOCTOR_AUTH_EVENT = "doctoresrd-doctor-auth";

/** Doctor token marker. */
export function getDoctorToken(): string | null {
  try {
    return localStorage.getItem(DOCTOR_TOKEN_KEY);
  } catch {
    return null;
  }
}

/** Whether a doctor is logged in. */
export function isDoctorLoggedIn(): boolean {
  return Boolean(getDoctorToken());
}

/** Notifies the app that doctor login changed. */
export function notifyDoctorAuthChanged(): void {
  try {
    window.dispatchEvent(new Event(DOCTOR_AUTH_EVENT));
  } catch {
    /* ignore */
  }
}

/** Clears the doctor session. */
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
