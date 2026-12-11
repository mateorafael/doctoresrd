/**
 * E2E: patient reviews.
 */
import type { Page } from "@playwright/test";
import { API_URL, DEMO_PASSWORD, DOCTORS } from "../support/env";
import { expect, loginDoctorUi, test } from "../support/fixtures";

const LUIS = DOCTORS.luis;

/** Logs in the demo patient. */
async function loginPatientUi(page: Page): Promise<void> {
  await page.goto("/login");
  await page.locator(".role-card--patient").click();
  await page.getByLabel("Correo electrónico").fill("paciente@example.com");
  await page.getByLabel("Contraseña").fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await expect(page).toHaveURL(/\/paciente$/);
}

test("sin sesión: búsqueda y perfil públicos, reseñas visibles, pero dejar una reseña pide iniciar sesión como paciente", async ({ page, api, pageErrors }) => {
  await page.goto("/");
  await page.goto(`/doctors/${LUIS.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Luis Cabrera");
  const reviews = page.locator("#profile-section-reviews");
  // Existing (older, anonymous) reviews stay displayed.
  await expect(reviews.locator(".review-list > li").first()).toBeVisible();
  // No form: a prompt with a link to /login instead.
  await expect(reviews.getByTestId("review-login-required")).toContainText("Inicia sesión como paciente para dejar una reseña");
  await expect(reviews.getByRole("button", { name: "Enviar reseña" })).toHaveCount(0);
  await expect(reviews.getByLabel("Comentario")).toHaveCount(0);
  await reviews.getByRole("link", { name: "Iniciar sesión" }).click();
  await expect(page).toHaveURL(/\/login\?tipo=paciente&volver=%2Fdoctores%2F/);
  // After logging in as a patient we come back to the doctor profile, with the form.
  await page.getByLabel("Correo electrónico").fill("paciente@example.com");
  await page.getByLabel("Contraseña").fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await expect(page).toHaveURL(new RegExp(`/doctores/${LUIS.id}`));
  await expect(page.locator("#profile-section-reviews").getByRole("button", { name: "Enviar reseña" })).toBeVisible();
  await expect(page.locator("#profile-section-reviews").getByLabel("Tu nombre")).toHaveCount(0);

  // The API refuses anonymous reviews too.
  const res = await api.post("/reviews", { data: { doctorId: LUIS.id, comment: "Anónima", patientDisplayName: "Anon" } });
  expect(res.status()).toBe(401);
  expect((await res.json()).code).toBe("PATIENT_LOGIN_REQUIRED");
  // Booking is unchanged: the booking page still opens without an account.
  const slots = await api.get(`/doctors/${LUIS.id}/slots`);
  expect(slots.ok()).toBeTruthy();
  expect(pageErrors).toEqual([]);
});

test("paciente con sesión deja reseña con etiquetas; queda pendiente hasta que el médico la acepta", async ({ page, pageErrors }) => {
  const comment = `Excelente trato, prueba automática ${Date.now().toString(36)}`;

  // --- Logged-in patient writes the review. ---
  // From another device: the API refuses reviews coming from the doctor's own recent
  // login IP (self-review guard), and locally everything is 127.0.0.1.
  await page.route(`${API_URL}/reviews`, (route) =>
    route.continue({ headers: { ...route.request().headers(), "x-forwarded-for": "203.0.113.7" } })
  );
  await loginPatientUi(page);
  await page.goto(`/doctors/${LUIS.id}`);
  const reviews = page.locator("#profile-section-reviews");
  await expect(reviews.getByTestId("review-login-required")).toHaveCount(0);
  await expect(reviews.getByLabel("Tu nombre")).toHaveCount(0);
  await expect(reviews.getByText("inicial de tu apellido")).toBeVisible();
  const picker = reviews.locator(".review-tag-picker");
  await picker.locator('label[data-tag="amable"]').click();
  await picker.locator('label[data-tag="explica_bien"]').click();
  await expect(picker.locator('label[data-tag="amable"]')).toHaveClass(/is-selected/);
  await expect(picker.locator('label[data-tag="explica_bien"]')).toHaveClass(/is-selected/);
  await reviews.getByLabel("Comentario").fill(comment);
  await reviews.getByRole("button", { name: "Enviar reseña" }).click();
  await expect(reviews.getByText("¡Gracias por tu reseña!")).toBeVisible();
  await expect(reviews.getByText("será revisada por el médico").first()).toBeVisible();

  // Pending: not on the public profile yet.
  await page.reload();
  await expect(page.locator("#profile-section-reviews .review-list")).toBeVisible();
  await expect(page.getByText(comment)).toHaveCount(0);

  // --- Doctor accepts it. ---
  await page.unroute(`${API_URL}/reviews`);
  await loginDoctorUi(page, LUIS.email);
  const pending = page.locator("#pending-reviews .review-moderation-item", { hasText: comment });
  await expect(pending).toBeVisible();
  await expect(pending.locator('.review-tag[data-tag="amable"]')).toBeVisible();
  await expect(pending.locator('.review-tag[data-tag="explica_bien"]')).toBeVisible();
  await pending.getByRole("button", { name: "Aceptar" }).click();
  await expect(page.locator("#pending-reviews").getByText("Reseña aceptada y publicada.")).toBeVisible();
  await expect(page.locator("#pending-reviews .review-moderation-item", { hasText: comment })).toHaveCount(0);

  // --- Now public, with its colored tags. ---
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await page.goto(`/doctors/${LUIS.id}`);
  const published = page.locator("#profile-section-reviews .review-list > li", { hasText: comment });
  await expect(published).toBeVisible();
  await expect(published.locator(".review-head strong")).toHaveText("Juan P.");
  await expect(published.locator('.review-tag[data-tag="amable"]')).toHaveAttribute("data-color", "yellow");
  await expect(published.locator('.review-tag[data-tag="explica_bien"]')).toHaveAttribute("data-color", "violet");
  expect(pageErrors).toEqual([]);
});

test("un médico con sesión iniciada no puede dejar reseñas", async ({ page, api, pageErrors }) => {
  await loginDoctorUi(page, LUIS.email);
  await page.goto(`/doctors/${DOCTORS.maria.id}`);
  const reviews = page.locator("#profile-section-reviews");
  // A doctor session is not a patient session: no form, the login prompt instead.
  await expect(reviews.getByTestId("review-login-required")).toBeVisible();
  await expect(reviews.getByRole("button", { name: "Enviar reseña" })).toHaveCount(0);

  // The API refuses a doctor token explicitly.
  const login = await api.post("/auth/doctor/login", { data: { email: LUIS.email, password: DEMO_PASSWORD } });
  const token = (await login.json()).token as string;
  const res = await api.post("/reviews", {
    headers: { Authorization: `Bearer ${token}` },
    data: { doctorId: DOCTORS.maria.id, comment: "Reseña de médico", patientDisplayName: "Dr. Luis" },
  });
  expect(res.status()).toBe(403);
  expect((await res.json()).code).toBe("DOCTOR_CANNOT_REVIEW");
  expect(pageErrors).toEqual([]);
});
