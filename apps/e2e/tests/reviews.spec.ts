import { API_URL, DOCTORS } from "../support/env";
import { expect, loginDoctorUi, test } from "../support/fixtures";

const LUIS = DOCTORS.luis;

test("paciente deja reseña con etiquetas; queda pendiente hasta que el médico la acepta", async ({ page, pageErrors }) => {
  const comment = `Excelente trato, prueba automática ${Date.now().toString(36)}`;

  // --- Patient (not logged in) writes the review. ---
  // From another device: the API refuses reviews coming from the doctor's own recent
  // login IP (self-review guard), and locally everything is 127.0.0.1.
  await page.route(`${API_URL}/reviews`, (route) =>
    route.continue({ headers: { ...route.request().headers(), "x-forwarded-for": "203.0.113.7" } })
  );
  await page.goto(`/doctors/${LUIS.id}`);
  const reviews = page.locator("#profile-section-reviews");
  await reviews.getByLabel("Tu nombre").fill("Paciente E2E");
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
  await expect(published.locator('.review-tag[data-tag="amable"]')).toHaveAttribute("data-color", "yellow");
  await expect(published.locator('.review-tag[data-tag="explica_bien"]')).toHaveAttribute("data-color", "violet");
  expect(pageErrors).toEqual([]);
});

test("un médico con sesión iniciada no puede dejar reseñas", async ({ page, api, pageErrors }) => {
  const comment = `Reseña de médico que no debe publicarse ${Date.now().toString(36)}`;
  await loginDoctorUi(page, LUIS.email);

  await page.goto(`/doctors/${DOCTORS.maria.id}`);
  const reviews = page.locator("#profile-section-reviews");
  await reviews.getByLabel("Tu nombre").fill("Dr. Luis");
  await reviews.getByLabel("Comentario").fill(comment);
  await reviews.getByRole("button", { name: "Enviar reseña" }).click();
  await expect(reviews.getByText("Los médicos no pueden dejar reseñas")).toBeVisible();
  await expect(reviews.getByText("¡Gracias por tu reseña!")).toHaveCount(0);

  // Nothing reached María's moderation queue.
  const login = await api.post("/auth/doctor/login", { data: { email: DOCTORS.maria.email, password: "password123" } });
  const token = (await login.json()).token as string;
  const res = await api.get("/doctors/me/reviews/pending", { headers: { Authorization: `Bearer ${token}` } });
  if (res.ok()) {
    const list = (await res.json()) as { comment: string }[];
    expect(list.map((r) => r.comment)).not.toContain(comment);
  }
  expect(pageErrors).toEqual([]);
});
