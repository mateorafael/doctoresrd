/**
 * Runs once after the API/web servers are up and before any test.
 *
 * A doctor is only publicly listed once an admin approved the exequátur, and the demo data
 * ships just one verified doctor. The flows exercise search, profiles, booking and reviews
 * of the other demo doctors, so approve them here through the real admin endpoint (the same
 * thing an admin does in Admin → Verificaciones). Idempotent: doctors already verified are skipped.
 */
import { request } from "@playwright/test";
import { ADMIN_PASSWORD, ADMIN_USER, API_URL, DOCTORS } from "./env";

const TO_APPROVE = [DOCTORS.luis, DOCTORS.ana, DOCTORS.elena];

export default async function globalSetup(): Promise<void> {
  const api = await request.newContext({ baseURL: API_URL });
  try {
    const login = await api.post("/auth/admin/login", { data: { username: ADMIN_USER, password: ADMIN_PASSWORD } });
    if (!login.ok()) throw new Error(`e2e global setup: admin login failed (${login.status()})`);
    const headers = { Authorization: `Bearer ${(await login.json()).token}` };
    for (const d of TO_APPROVE) {
      const row = await api.get(`/admin/doctors/${d.id}`, { headers });
      if (row.ok() && (await row.json()).verificationStatus === "verified") continue;
      const res = await api.patch(`/admin/verifications/${d.id}`, { headers, data: { action: "approve" } });
      if (!res.ok()) throw new Error(`e2e global setup: could not approve ${d.id}: ${res.status()} ${await res.text()}`);
    }
  } finally {
    await api.dispose();
  }
}
