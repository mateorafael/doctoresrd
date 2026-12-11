/**
 * E2E: medical record entries, prescriptions and fulfillment.
 */
import fs from "node:fs";
import type { Page } from "@playwright/test";
import { DEMO_PASSWORD, DOCTORS } from "../support/env";
import { doctorToken, expect, loginDoctorUi, test } from "../support/fixtures";

/**
 * EMR phase 2: the expediente — color-coded expandable entries (newest first),
 * doctor adds a receta (PDF) and edits the medical bio, lab adds a result with a
 * PDF attachment, pharmacy sees only recetas, patient sees own record read-only.
 */
const PATIENT = { email: "paciente@example.com", name: "Juan Pérez", cedula: "001-1234567-8" };

/** Unique suffix for test data. */
function uniq(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
}

/** Minimal valid PDF bytes (magic bytes are what the API checks). */
function tinyPdf(text: string): Buffer {
  return Buffer.from(
    `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\n% ${text}\ntrailer << /Root 1 0 R >>\n%%EOF\n`,
    "latin1"
  );
}

/** Logs in a patient, pharmacy or laboratory. */
async function loginAccount(page: Page, cls: "patient" | "pharmacy" | "lab", email: string): Promise<void> {
  await page.goto("/login");
  await page.locator(`.role-card--${cls}`).click();
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña").fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
}

/** Searches the demo patient by cédula. */
async function searchDemoPatient(page: Page): Promise<void> {
  await page.locator("#site-nav").getByRole("link", { name: "Buscar Paciente" }).click();
  await page.getByLabel("Cédula").fill(PATIENT.cedula);
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(page.getByRole("heading", { name: PATIENT.name })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Expediente médico" })).toBeVisible();
  await expect(page.locator(".record-item").first()).toBeVisible();
}

test.describe("Expediente: doctor", () => {
  test("ve el expediente, expande/colapsa, firma una receta, descarga el PDF y edita datos médicos", async ({ page }) => {
    await loginDoctorUi(page, DOCTORS.maria.email);
    await searchDemoPatient(page);

    // Expand / collapse (click, click again).
    const rx = page.locator('.record-item[data-entry-type="prescription"]').first();
    const head = rx.locator(".record-item__head");
    await expect(head).toHaveAttribute("aria-expanded", "false");
    await head.click();
    await expect(head).toHaveAttribute("aria-expanded", "true");
    await expect(rx.getByText(/Firmado por .+, Exequátur/)).toBeVisible();
    await head.click();
    await expect(head).toHaveAttribute("aria-expanded", "false");
    await expect(rx.getByText(/Firmado por/)).toHaveCount(0);

    // New prescription.
    const drug = `Amoxicilina ${uniq()}`;
    await page.getByRole("button", { name: "+ Agregar entrada" }).click();
    const form = page.getByRole("form", { name: "Agregar entrada" });
    await form.getByLabel("Tipo de entrada").selectOption("prescription");
    await form.getByLabel("Diagnóstico (opcional)").fill("Faringitis aguda");
    const med = form.locator('[data-med-index="0"]');
    await med.getByLabel("Medicamento").fill(drug);
    await med.getByLabel("Concentración").fill("500 mg");
    await med.getByLabel("Forma").fill("Cápsula");
    await med.getByLabel("Dosis").fill("1 cápsula");
    await med.getByLabel("Frecuencia").fill("cada 8 horas");
    await med.getByLabel("Duración").fill("7 días");
    await med.getByLabel("Cantidad").fill("21 cápsulas");
    await med.getByLabel("Indicaciones (opcional)").fill("Tomar con alimentos");
    await form.getByRole("button", { name: "Firmar y guardar" }).click();
    await expect(page.getByText("Entrada guardada en el expediente.")).toBeVisible();

    // Newest first, orange, signed.
    const first = page.locator(".record-item").first();
    await expect(first).toHaveAttribute("data-entry-type", "prescription");
    await expect(first).toContainText(drug);
    await expect(first).toHaveCSS("border-left-color", "rgb(59, 130, 246)") // prescription = #3b82f6 (blue palette, #136);
    await first.locator(".record-item__head").click();
    await expect(first.getByText("Firmado por Dra. María Fernández, Exequátur 12345 — Clínica del Corazón")).toBeVisible();
    await expect(first.getByText("21 cápsulas", { exact: false })).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      first.getByRole("button", { name: "Descargar receta (PDF)" }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^receta-\d{4}-\d{2}-\d{2}-rec-.+\.pdf$/);
    const file = await download.path();
    expect(fs.readFileSync(file!).subarray(0, 5).toString()).toBe("%PDF-");

    // Correction (no edit/delete): a new linked entry; the original stays, marked "Corregida".
    await first.getByRole("button", { name: "Corregir" }).click();
    const fix = page.getByRole("form", { name: "Corregir" });
    await expect(fix.getByText(/La original se conserva/)).toBeVisible();
    await fix.locator('[data-med-index="0"]').getByLabel("Cantidad").fill("30 cápsulas");
    await fix.getByRole("button", { name: "Firmar y guardar" }).click();
    await expect(page.getByText("Entrada guardada en el expediente.")).toBeVisible();
    const corrected = page.locator(".record-item", { hasText: drug });
    await expect(corrected).toHaveCount(2);
    await expect(corrected.nth(0).locator(".record-badge", { hasText: "Corrección" })).toBeVisible();
    await expect(corrected.nth(1).locator(".record-badge", { hasText: "Corregida" })).toBeVisible();

    // Header tags (doctor only): type + category + Agregar, chips with ×, Guardar etiquetas.
    const allergy = `Sulfa ${uniq()}`;
    const contMed = `Losartán 50 mg ${uniq()}`;
    await page.getByRole("button", { name: /Editar etiquetas/ }).click();
    const editor = page.getByTestId("tag-editor");
    await editor.getByLabel("Nueva etiqueta").fill(allergy);
    await editor.getByLabel("Categoría").selectOption("allergy");
    await editor.getByRole("button", { name: "Agregar", exact: true }).click();
    await editor.getByLabel("Nueva etiqueta").fill(contMed);
    await editor.getByLabel("Categoría").selectOption("medication");
    await editor.getByRole("button", { name: "Agregar", exact: true }).click();
    await expect(editor.getByRole("button", { name: `Quitar ${allergy}` })).toBeVisible();
    await editor.getByRole("button", { name: "Guardar etiquetas" }).click();
    await expect(editor).toHaveCount(0);
    const header = page.locator(".emr-profile");
    await expect(header.locator(".patient-tag--allergy", { hasText: allergy })).toBeVisible();
    await expect(header.locator(".patient-tag--medication", { hasText: contMed })).toBeVisible();
    await expect(page.getByText(/Actualizado por Dra. María Fernández/)).toBeVisible();
    // Visible change history.
    const tagHistory = page.getByTestId("tag-history");
    await tagHistory.locator("summary").click();
    await expect(tagHistory).toContainText(`Dra. María Fernández agregó alergia «${allergy}»`);
    await expect(tagHistory).toContainText(`agregó medicamento continuo «${contMed}»`);

    // Remove both again with the × (keeps the demo patient unchanged for other tests).
    await page.getByRole("button", { name: /Editar etiquetas/ }).click();
    await editor.getByRole("button", { name: `Quitar ${allergy}` }).click();
    await editor.getByRole("button", { name: `Quitar ${contMed}` }).click();
    await editor.getByRole("button", { name: "Guardar etiquetas" }).click();
    await expect(editor).toHaveCount(0);
    await expect(header.locator(".patient-tag", { hasText: allergy })).toHaveCount(0);
    await expect(tagHistory).toContainText(`Dra. María Fernández quitó alergia «${allergy}»`);
    await expect(page.getByText(/Actualizado por Dra. María Fernández/)).toBeVisible();
  });
});

test.describe("Expediente: laboratorio", () => {
  test("solo agrega resultados de laboratorio, con PDF adjunto", async ({ page }) => {
    await loginAccount(page, "lab", "laboratorio@example.com");
    await expect(page).toHaveURL(/\/laboratorio$/);
    await searchDemoPatient(page);
    // Lab only sees lab orders and results (not notes / prescriptions) and can't edit the bio.
    await expect(page.getByText(/solo ves las órdenes de laboratorio/)).toBeVisible();
    const labTypes = await page.locator(".record-item").evaluateAll((els) => els.map((e) => e.getAttribute("data-entry-type")));
    for (const ty of labTypes) expect(["lab_order", "lab_result"]).toContain(ty);
    await expect(page.getByRole("button", { name: /Editar (tipo de sangre|etiquetas)/ })).toHaveCount(0);
    await expect(page.getByTestId("tag-history")).toBeVisible();

    const test = `Perfil lipídico ${uniq()}`;
    await page.getByRole("button", { name: "+ Agregar resultado de laboratorio" }).click();
    const form = page.getByRole("form", { name: "Agregar entrada" });
    await expect(form.getByLabel("Tipo de entrada")).toHaveCount(0);
    await form.getByLabel("Título").fill(test);
    await form.getByLabel("Resultado").fill("LDL 120 mg/dL");
    await form.getByLabel("Firmado por (bioanalista, opcional)").fill("Lic. Pedro Ruiz");
    await form.getByLabel("Adjuntos").setInputFiles({ name: "lipidos.pdf", mimeType: "application/pdf", buffer: tinyPdf(test) });
    await form.getByRole("button", { name: "Firmar y guardar" }).click();
    await expect(page.getByText("Entrada guardada en el expediente.")).toBeVisible();

    const entry = page.locator(".record-item", { hasText: test });
    await expect(entry).toHaveAttribute("data-entry-type", "lab_result");
    await entry.locator(".record-item__head").click();
    await expect(entry.getByText("Firmado por Lic. Pedro Ruiz, Habilitación MISPAS LAB-0001 — Laboratorio Clínico Duarte")).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      entry.getByRole("button", { name: /lipidos\.pdf/ }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("lipidos.pdf");
    // The lab may correct its own result, but never a doctor's order.
    await expect(entry.getByRole("button", { name: "Corregir" })).toHaveCount(1);
    for (const order of await page.locator('.record-item[data-entry-type="lab_order"]').all()) {
      await order.locator(".record-item__head").click();
      await expect(order.getByRole("button", { name: "Corregir" })).toHaveCount(0);
    }
  });
});

test.describe("Expediente: farmacia", () => {
  test("ve solo recetas y datos básicos; no puede agregar", async ({ page }) => {
    await loginAccount(page, "pharmacy", "farmacia@example.com");
    await expect(page).toHaveURL(/\/farmacia$/);
    await searchDemoPatient(page);
    await expect(page.getByText(/solo ves las recetas/)).toBeVisible();
    const types = await page.locator(".record-item").evaluateAll((els) => els.map((e) => e.getAttribute("data-entry-type")));
    expect(types.length).toBeGreaterThan(0);
    expect(new Set(types)).toEqual(new Set(["prescription"]));
    // Read-only record: no "+ Agregar entrada" (patients may still add their own insurance).
    await expect(page.getByRole("button", { name: /Agregar entrada/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Editar (tipo de sangre|etiquetas)/ })).toHaveCount(0);
    await expect(page.getByTestId("tag-history")).toBeVisible();
    // Phase 3: allergies + continuous medications as tags in the header.
    await expect(page.locator(".emr-profile .patient-tag--allergy", { hasText: "Penicilina" })).toBeVisible();
    await expect(page.locator(".emr-profile .patient-tag--medication").first()).toBeVisible();
  });

  test("marca una receta como despachada una sola vez; todos ven «Despachada por…»", async ({ page, api }) => {
    // A fresh receta from the doctor (so the test can run again on the same database).
    const doc = await doctorToken(api, DOCTORS.maria.email);
    const auth = { Authorization: `Bearer ${doc}` };
    const found = await api.post("/patients/lookup", { headers: auth, data: { cedula: PATIENT.cedula } });
    expect(found.ok()).toBeTruthy();
    const patientId = (await found.json()).id as string;
    const drug = `Azitromicina ${uniq()}`;
    const created = await api.post(`/patients/${patientId}/records`, {
      headers: auth,
      data: {
        type: "prescription",
        locationId: "loc-1",
        medications: [
          { name: drug, concentration: "500 mg", form: "Tableta", dose: "1", frequency: "diaria", duration: "3 días", quantity: "3", instructions: "" },
        ],
      },
    });
    expect(created.status()).toBe(201);
    const entryId = (await created.json()).id as string;

    await loginAccount(page, "pharmacy", "farmacia@example.com");
    await expect(page).toHaveURL(/\/farmacia$/);
    await searchDemoPatient(page);
    const rx = page.locator(".record-item", { hasText: drug });
    await rx.locator(".record-item__head").click();
    await rx.getByRole("button", { name: "Marcar como despachada" }).click();
    await expect(rx.getByText(/Solo se puede marcar una vez/)).toBeVisible();
    await rx.getByRole("button", { name: "Sí, despachada" }).click();
    await expect(page.getByText("Receta marcada como despachada.")).toBeVisible();
    await expect(rx.locator(".record-badge--dispensed")).toHaveText("Despachada");
    await expect(rx.getByTestId("dispensed-line")).toContainText("Despachada por Farmacia Central — Naco");
    await expect(rx.getByRole("button", { name: "Marcar como despachada" })).toHaveCount(0);

    // A second attempt (e.g. another branch / double click) is refused by the API.
    const pharm = await api.post("/auth/pharmacy/login", { data: { email: "farmacia@example.com", password: DEMO_PASSWORD } });
    const ptoken = (await pharm.json()).token as string;
    const again = await api.post(`/records/${entryId}/fulfill`, { headers: { Authorization: `Bearer ${ptoken}` }, data: {} });
    expect(again.status()).toBe(409);
    expect((await again.json()).code).toBe("ALREADY_DISPENSED");

    // The patient sees it too.
    await page.goto("/");
    await page.evaluate(() => localStorage.clear());
    await loginAccount(page, "patient", PATIENT.email);
    const mine = page.locator(".record-item", { hasText: drug });
    await expect(mine.locator(".record-badge--dispensed")).toBeVisible();
    await mine.locator(".record-item__head").click();
    await expect(mine.getByTestId("dispensed-line")).toContainText("Despachada por Farmacia Central — Naco");
  });
});

test.describe("Expediente: receta corregida después de despacharse (fase 4)", () => {
  test("el médico la corrige → queda «Anulada» y la farmacia recibe una alerta", async ({ page, api }) => {
    const doc = await doctorToken(api, DOCTORS.maria.email);
    const auth = { Authorization: `Bearer ${doc}` };
    const found = await api.post("/patients/lookup", { headers: auth, data: { cedula: PATIENT.cedula } });
    expect(found.ok()).toBeTruthy();
    const patientId = (await found.json()).id as string;
    const drug = `Ciprofloxacino ${uniq()}`;
    const created = await api.post(`/patients/${patientId}/records`, {
      headers: auth,
      data: {
        type: "prescription",
        locationId: "loc-1",
        medications: [
          { name: drug, concentration: "500 mg", form: "Tableta", dose: "1", frequency: "cada 12 horas", duration: "5 días", quantity: "10", instructions: "" },
        ],
      },
    });
    expect(created.status()).toBe(201);
    const entryId = (await created.json()).id as string;
    const pharm = await api.post("/auth/pharmacy/login", { data: { email: "farmacia@example.com", password: DEMO_PASSWORD } });
    const ptoken = (await pharm.json()).token as string;
    const fulfilled = await api.post(`/records/${entryId}/fulfill`, { headers: { Authorization: `Bearer ${ptoken}` }, data: {} });
    expect(fulfilled.ok()).toBeTruthy();

    // Doctor corrects it in the UI: warned that it will be voided.
    await loginDoctorUi(page, DOCTORS.maria.email);
    await searchDemoPatient(page);
    const rx = page.locator(".record-item", { hasText: drug });
    await rx.locator(".record-item__head").click();
    await rx.getByRole("button", { name: "Corregir" }).click();
    const fix = page.getByRole("form", { name: "Corregir" });
    await expect(fix.getByTestId("amend-dispensed-warning")).toContainText("Farmacia Central — Naco");
    const fixed = `Levofloxacino ${uniq()}`;
    await fix.locator('[data-med-index="0"]').getByLabel("Medicamento").fill(fixed);
    await fix.getByRole("button", { name: "Firmar y guardar" }).click();
    await expect(page.getByText("Entrada guardada en el expediente.")).toBeVisible();
    const original = page.locator(".record-item", { hasText: drug }).filter({ hasNotText: fixed });
    await expect(original.getByTestId("voided-badge")).toHaveText("Anulada");

    // Pharmacy: alert on the profile, "Anulada" in the record.
    await page.goto("/");
    await page.evaluate(() => localStorage.clear());
    await loginAccount(page, "pharmacy", "farmacia@example.com");
    await expect(page).toHaveURL(/\/farmacia$/);
    const alert = page.getByTestId("facility-alert").filter({ hasText: drug });
    await expect(alert).toContainText(fixed);
    await expect(alert).toContainText(PATIENT.name);
    await expect(alert).toContainText("Dra. María Fernández");
    await expect(alert).not.toContainText(PATIENT.cedula);
    await alert.getByRole("button", { name: "Ya contacté al paciente" }).click();
    await expect(alert).toContainText("Atendida el");

    await searchDemoPatient(page);
    const seen = page.locator(".record-item", { hasText: drug }).filter({ hasNotText: fixed });
    await expect(seen.getByTestId("voided-badge")).toHaveText("Anulada");
    await seen.locator(".record-item__head").click();
    await expect(seen.getByTestId("voided-note")).toContainText("no despachar esta");
    await expect(seen.getByRole("button", { name: "Marcar como despachada" })).toHaveCount(0);
  });
});

test.describe("Expediente: paciente", () => {
  test("ve su historial completo, solo lectura, y descarga su receta", async ({ page }) => {
    await loginAccount(page, "patient", PATIENT.email);
    await expect(page).toHaveURL(/\/paciente$/);
    await expect(page.getByRole("heading", { name: "Mi historial médico" })).toBeVisible();
    const items = page.locator(".record-item");
    await expect(items.first()).toBeVisible();
    const types = new Set(await items.evaluateAll((els) => els.map((e) => e.getAttribute("data-entry-type"))));
    for (const t of ["prescription", "note", "lab_result", "vaccination"]) expect(types.has(t)).toBe(true);
    // Newest first.
    const dates = await page.locator(".record-item time").evaluateAll((els) => els.map((e) => e.getAttribute("datetime") ?? ""));
    expect([...dates].sort().reverse()).toEqual(dates);
    // Read-only record: no "+ Agregar entrada" (patients may still add their own insurance).
    await expect(page.getByRole("button", { name: /Agregar entrada/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Editar (tipo de sangre|etiquetas)/ })).toHaveCount(0);
    await expect(page.getByTestId("tag-history")).toBeVisible();
    await expect(page.locator(".emr-profile .patient-tag--allergy", { hasText: "Penicilina" })).toBeVisible();
    await expect(page.locator(".emr-profile .patient-tag--medication", { hasText: "Metformina 500 mg" })).toBeVisible();

    const rx = page.locator('.record-item[data-entry-type="prescription"]').last();
    await rx.locator(".record-item__head").click();
    await expect(rx.getByRole("button", { name: "Corregir" })).toHaveCount(0);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      rx.getByRole("button", { name: "Descargar receta (PDF)" }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  });
});

test.describe("Órdenes de laboratorio", () => {
  test("el médico crea una orden; el laboratorio la ve y la procesa una sola vez", async ({ page, api }) => {
    const reason = `Control ${uniq()}`;
    // Doctor creates the order in the UI.
    await loginDoctorUi(page, DOCTORS.maria.email);
    await searchDemoPatient(page);
    await page.getByRole("button", { name: "+ Agregar entrada" }).click();
    const form = page.getByRole("form", { name: "Agregar entrada" });
    await form.getByLabel("Tipo de entrada").selectOption("lab_order");
    await form.getByLabel("Motivo o diagnóstico").fill(reason);
    await form.getByLabel("Estudio", { exact: true }).first().fill("Hemograma completo");
    await form.getByRole("button", { name: "+ Agregar estudio" }).click();
    await form.getByLabel("Estudio", { exact: true }).nth(1).fill("Perfil lipídico");
    await form.getByLabel("Urgencia").selectOption("urgent");
    await form.getByLabel("Paciente en ayunas").check();
    await form.getByRole("button", { name: "Firmar y guardar" }).click();
    await expect(page.getByText("Entrada guardada en el expediente.")).toBeVisible();
    const order = page.locator('.record-item[data-entry-type="lab_order"]', { hasText: "Hemograma completo, Perfil lipídico" }).first();
    await order.locator(".record-item__head").click();
    await expect(order.getByTestId("lab-order-details")).toContainText(reason);
    await expect(order.getByTestId("lab-order-details")).toContainText("Urgente");
    const [pdf] = await Promise.all([page.waitForEvent("download"), order.getByRole("button", { name: "Descargar orden (PDF)" }).click()]);
    expect(pdf.suggestedFilename()).toMatch(/^orden-laboratorio-/);
    await page.evaluate(() => localStorage.clear());

    // The pharmacy never sees it.
    await loginAccount(page, "pharmacy", "farmacia@example.com");
    await searchDemoPatient(page);
    await expect(page.locator('.record-item[data-entry-type="lab_order"]')).toHaveCount(0);
    await page.evaluate(() => localStorage.clear());

    // The lab sees it and processes it once.
    await loginAccount(page, "lab", "laboratorio@example.com");
    await expect(page).toHaveURL(/\/laboratorio$/);
    await searchDemoPatient(page);
    const lo = page.locator('.record-item[data-entry-type="lab_order"]', { hasText: "Hemograma completo, Perfil lipídico" }).first();
    await lo.locator(".record-item__head").click();
    await lo.getByRole("button", { name: "Marcar como procesada" }).click();
    await expect(lo.getByText(/Solo se puede marcar una vez/)).toBeVisible();
    await lo.getByRole("button", { name: "Sí, procesada" }).click();
    await expect(page.getByText("Orden marcada como procesada.")).toBeVisible();
    await expect(lo.locator(".record-badge--dispensed")).toHaveText("Procesada");
    await expect(lo.getByTestId("dispensed-line")).toContainText("Procesada por Laboratorio Clínico Duarte");
    await expect(lo.getByRole("button", { name: "Marcar como procesada" })).toHaveCount(0);

    // Second attempt via the API is refused.
    const labLogin = await api.post("/auth/laboratory/login", { data: { email: "laboratorio@example.com", password: DEMO_PASSWORD } });
    const token = (await labLogin.json()).token as string;
    const id = await lo.getAttribute("data-entry-id");
    const again = await api.post(`/records/${id}/fulfill`, { headers: { Authorization: `Bearer ${token}` }, data: {} });
    expect(again.status()).toBe(409);
    expect((await again.json()).code).toBe("ALREADY_PROCESSED");
  });
});

test.describe("Códigos CIE-10 / LOINC / DSM-5 (sugerencias sin IA)", () => {
  test("el médico escribe un comentario, confirma un código y queda la nota codificada debajo; sin confirmar no se agrega nada", async ({ page }) => {
    const mark = uniq();
    await loginDoctorUi(page, DOCTORS.maria.email);
    await searchDemoPatient(page);
    await page.getByRole("button", { name: "+ Agregar entrada" }).click();
    const form = page.getByRole("form", { name: "Agregar entrada" });
    await form.getByLabel("Título").fill(`Consulta ${mark}`);
    await form.getByLabel("Descripción").fill("Paciente con tos persistente, sin fiebre. Solicito hemoglobina glicosilada.");
    // Suggestions appear (debounced) but nothing is confirmed on its own.
    const cough = form.getByRole("button", { name: "Confirmar código CIE-10 R05" });
    await expect(cough).toBeVisible();
    await expect(form.getByRole("button", { name: /Confirmar código CIE-10 R50/ })).toHaveCount(0);
    await expect(form.getByText("Ignorado por estar negado: fiebre")).toBeVisible();
    await expect(form.locator(".code-note")).toHaveCount(0);
    // Tap to confirm: the coded note shows right under the comment.
    await cough.click();
    await form.getByRole("button", { name: "Confirmar código LOINC 4548-4" }).click();
    const draft = form.locator(".code-note");
    await expect(draft).toContainText("R05");
    await expect(draft).toContainText("Tos");
    await expect(draft).toContainText("4548-4");
    await expect(form.getByRole("button", { name: "Confirmar código CIE-10 R05" })).toHaveCount(0);
    // Remove one, keep the other.
    await draft.getByRole("button", { name: "Quitar código 4548-4" }).click();
    await expect(draft).not.toContainText("4548-4");
    await form.getByRole("button", { name: "Firmar y guardar" }).click();
    await expect(page.getByText("Entrada guardada en el expediente.")).toBeVisible();
    const entry = page.locator('.record-item[data-entry-type="note"]', { hasText: `Consulta ${mark}` }).first();
    await entry.locator(".record-item__head").click();
    const coded = entry.getByTestId("coded-note");
    await expect(coded).toContainText("CIE-10");
    await expect(coded).toContainText("R05");
    await expect(coded).not.toContainText("R50");
    await expect(coded).not.toContainText("4548-4");
    // It sits right under the comment text.
    const order = await entry.evaluate((el) => {
      const text = el.querySelector(".record-item__text")!;
      return text.nextElementSibling?.getAttribute("data-testid");
    });
    expect(order).toBe("coded-note");
  });

  test("sin confirmar ningún código la nota se guarda sin códigos", async ({ page }) => {
    const mark = uniq();
    await loginDoctorUi(page, DOCTORS.maria.email);
    await searchDemoPatient(page);
    await page.getByRole("button", { name: "+ Agregar entrada" }).click();
    const form = page.getByRole("form", { name: "Agregar entrada" });
    await form.getByLabel("Título").fill(`Sin códigos ${mark}`);
    await form.getByLabel("Descripción").fill("Hipertensión arterial en control");
    await expect(form.getByRole("button", { name: "Confirmar código CIE-10 I10" })).toBeVisible();
    await form.getByRole("button", { name: "Firmar y guardar" }).click();
    await expect(page.getByText("Entrada guardada en el expediente.")).toBeVisible();
    const entry = page.locator('.record-item[data-entry-type="note"]', { hasText: `Sin códigos ${mark}` }).first();
    await entry.locator(".record-item__head").click();
    await expect(entry.getByTestId("coded-note")).toHaveCount(0);
  });
});
