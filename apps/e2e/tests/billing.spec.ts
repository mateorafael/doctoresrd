/**
 * E2E: doctor billing and boost.
 */
import { expect, test, adminToken } from "../support/fixtures";
import { ADMIN_PASSWORD, ADMIN_USER } from "../support/env";
import type { APIRequestContext, Page } from "@playwright/test";

/**
 * Billing in fake mode (no real charges): a new doctor is inactive until paying the
 * plan, then public; no paying twice; boost RD$500 / 3 days once; cancel + Reactivar.
 */
async function storedToken(page: Page): Promise<string> {
  // The JWT lives in the httpOnly drd_session cookie (localStorage only keeps a marker).
  const token = (await page.context().cookies()).find((c) => c.name === "drd_session")?.value;
  expect(token).toBeTruthy();
  return token!;
}

/** Doctor names returned by a search. */
async function searchNames(api: APIRequestContext, q: string): Promise<string[]> {
  const res = await api.get("/doctors", { params: { q } });
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { name: string }[]).map((d) => d.name);
}

test("médico nuevo: inactivo → paga anual RD$5,400 → visible; sin doble pago; impulso; cancelar y reactivar", async ({
  page,
  api,
  pageErrors,
}) => {
  const suffix = Date.now().toString(36);
  const name = `Dra. Prueba Pago ${suffix}`;
  const email = `pago.${suffix}@example.com`;

  // --- Sign up. ---
  await page.goto("/doctor");
  await page.getByRole("button", { name: "¿Nuevo? Regístrate" }).click();
  await page.getByLabel("Nombre completo").fill(name);
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña").fill("Prueba-Pago-Segura-2026");
  await page.getByTestId("terms-checkbox").getByRole("checkbox").check();
  await page.getByRole("button", { name: "Registrarse" }).click();

  // Inactive until paid: banner in the Doctor Area, hidden from the public.
  await expect(page.getByTestId("plan-inactive-banner")).toBeVisible();
  await expect(page.getByTestId("plan-inactive-banner")).toContainText("Inactivo: activa tu plan");
  const profileHref = await page.getByRole("link", { name: "Ver mi perfil" }).getAttribute("href");
  const doctorId = profileHref!.split("/").pop()!;
  expect(await searchNames(api, suffix)).not.toContain(name);
  const hidden = await api.get(`/doctors/${doctorId}`);
  expect(hidden.status()).toBe(404);
  expect((await hidden.json()).code).toBe("PROFILE_INACTIVE");
  const token = await storedToken(page);

  // --- Pay the yearly plan (RD$5,400) with the exequátur fields. ---
  const plan = page.locator("#plan");
  await plan.getByRole("radio", { name: /Anual/ }).check();
  await expect(plan.locator(".plan-option.is-selected")).toContainText("RD$5,400/año");
  await plan.locator("#plan-exequatur-number").fill(`E2E-${suffix}`);
  await plan.locator("#plan-exequatur-specialty").selectOption({ label: "Odontología" });
  await plan.getByRole("button", { name: "Pagar RD$5,400 y activar" }).click();

  await expect(plan.locator(".billing-plan")).toContainText("Plan activo");
  await expect(plan.locator(".billing-plan")).toContainText("RD$5,400");

  // Paid, but a doctor is only listed once an admin approves the exequátur: still hidden for now.
  expect(await searchNames(api, suffix)).not.toContain(name);
  const admin = await adminToken(api, ADMIN_USER, ADMIN_PASSWORD);
  const approve = await api.patch(`/admin/verifications/${doctorId}`, { headers: { Authorization: `Bearer ${admin}` }, data: { action: "approve" } });
  expect(approve.ok(), "admin approves the exequátur").toBeTruthy();
  await page.reload();
  await expect(plan.locator(".billing-plan")).toContainText("Plan activo");
  await expect(page.getByTestId("plan-inactive-banner")).toHaveCount(0);

  // Now public: search + profile.
  expect(await searchNames(api, suffix)).toContain(name);
  expect((await api.get(`/doctors/${doctorId}`)).status()).toBe(200);
  await page.goto("/");
  await page.getByLabel("Nombre del médico").fill(suffix);
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(page.getByTestId("search-results-list")).toContainText(name);

  // --- Can't buy the plan twice: no pay button, and the API refuses. ---
  await page.goto("/doctor");
  await expect(plan.locator(".billing-plan")).toContainText("Plan activo");
  await expect(plan.getByRole("button", { name: /^Pagar RD\$/ })).toHaveCount(0);
  const again = await api.post("/billing/subscribe", {
    headers: { Authorization: `Bearer ${token}` },
    data: { plan: "yearly" },
  });
  expect(again.status()).toBe(409);
  expect((await again.json()).code).toBe("SUBSCRIPTION_ALREADY_ACTIVE");

  // --- Boost RD$500 / 3 days, once. ---
  await plan.getByRole("button", { name: "RD$500 por 3 días · Pago único" }).click();
  await expect(plan).toContainText("Impulso activo hasta");
  await expect(plan.getByRole("button", { name: "RD$500 por 3 días · Pago único" })).toHaveCount(0);
  const boostAgain = await api.post("/billing/boost", { headers: { Authorization: `Bearer ${token}` }, data: {} });
  expect(boostAgain.status()).toBe(409);
  expect((await boostAgain.json()).code).toBe("BOOST_ALREADY_ACTIVE");

  // --- Cancel the plan (stays public until the end date) and Reactivar. ---
  await plan.getByRole("button", { name: "Cancelar plan" }).click();
  await plan.getByRole("button", { name: "Sí, cancelar plan" }).click();
  await expect(plan).toContainText("Cancelaste tu plan");
  await expect(plan.locator(".billing-plan")).toContainText("Plan cancelado");
  expect((await api.get(`/doctors/${doctorId}`)).status()).toBe(200);
  await plan.getByRole("button", { name: "Reactivar" }).click();
  await expect(plan).toContainText("Tu plan está activo de nuevo");
  await expect(plan.locator(".billing-plan")).toContainText("Plan activo");
  expect(pageErrors).toEqual([]);
});
