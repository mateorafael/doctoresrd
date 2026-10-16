import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { PrivacyConsentNote } from "../components/PrivacyConsentNote";
import { I18nProvider } from "../i18n/context";
import { PRIVACY_CONTACT_EMAIL, PrivacyPage } from "./PrivacyPage";

const html = renderToStaticMarkup(
  createElement(MemoryRouter, null, createElement(I18nProvider, null, createElement(PrivacyPage)))
);

describe("Política de Privacidad (/privacidad)", () => {
  it("says reviews require a patient account (older anonymous reviews stay displayed)", () => {
    const text = html.replace(/\s+/g, " ");
    assert.ok(text.includes("para dejar una reseña debes iniciar sesión con tu cuenta de paciente"));
    assert.ok(text.includes("sin cuenta, se siguen mostrando"));
  });

  it("describes the optional seguro médico data, who can edit it and who sees it", () => {
    const text = html.replace(/\s+/g, " ");
    assert.ok(text.includes("Seguro médico</strong>") || text.includes("Seguro médico"));
    assert.ok(text.includes("número de afiliado o póliza"));
    assert.ok(text.includes("farmacias y laboratorios"));
    assert.ok(text.includes("registro de accesos"));
  });

  it("covers dependents, lab orders, dental notes, code suggestions (no AI), admin users and per-role sharing", () => {
    const text = html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
    for (const s of [
      "Dependientes (menores de 18 años) y tutores",
      "Órdenes de laboratorio",
      "Notas dentales",
      "sin inteligencia artificial",
      "Organización Panamericana de la Salud (OMS/OPS)",
      "En «Usuarios» ve el listado",
      "marcar una orden como procesada",
      "No ven notas, notas dentales",
      "WhatsApp (opcional)",
      "Seguro médico",
      "«María P.»",
    ]) assert.ok(text.includes(s) || text.includes(s.replace("marcar", "marcar")), s);
  });

  it("says doctors can create a patient profile on the patient's behalf (claimed with a code)", () => {
    const text = html.replace(/\s+/g, " ");
    assert.ok(text.includes("Perfil creado por tu médico"));
    assert.ok(text.includes("un médico verificado puede crear tu perfil de paciente en tu nombre"));
    assert.ok(text.includes("código de un solo uso"));
  });

  it("names the responsible entity with its domicilio and never publishes an RNC number", () => {
    const t = html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ");
    assert.ok(t.includes("Mateo & Co., S.R.L."));
    assert.ok(
      t.includes("Domicilio: Los Jardines Metropolitanos, Callejón 10, Casa 9, Santiago, República Dominicana")
    );
    assert.ok(t.includes("RNC: disponible a solicitud"));
    assert.ok(t.includes("se proporciona cuando sea solicitado"));
    assert.ok(t.includes("Correo: privacidad@doctoresrd.com"));
    assert.doesNotMatch(t, /RNC:?\s*[\d-]{5,}/);
  });

  it("renders the title, effective date and contact email", () => {
    assert.match(html, /<h1>Política de privacidad<\/h1>/);
    assert.match(html, /17 de octubre de 2026/);
    assert.equal(PRIVACY_CONTACT_EMAIL, "privacidad@doctoresrd.com");
    assert.ok(html.includes(`mailto:${PRIVACY_CONTACT_EMAIL}`));
  });

  it("covers Ley 172-13, rights, Google Limited Use and the no-medical-care notice", () => {
    for (const needle of [
      "Ley núm. 172-13",
      "No\n          presta servicios médicos".replace(/\s+/g, " "),
      "Rectificación",
      "Cancelación o supresión",
      "Oposición",
      "habeas data",
      "Uso Limitado",
      "https://developers.google.com/terms/api-services-user-data-policy",
      "calendar.events",
      "userinfo.email",
      "Estados Unidos",
      "Menores de edad",
      "localStorage",
    ]) {
      assert.ok(html.replace(/\s+/g, " ").includes(needle), `missing: ${needle}`);
    }
  });

  it("covers the EMR: roles, records, visibility, access log, verification, emails, retention, consent", () => {
    const text = html.replace(/\s+/g, " ");
    for (const needle of [
      "Farmacia",
      "Laboratorio",
      "Administrador",
      "notas de consulta, procedimientos médicos, procedimientos dentales, recetas, resultados de laboratorio y vacunas",
      "alergias, medicamentos continuos y condiciones",
      "solo las recetas",
      "solo pueden agregar resultados de laboratorio",
      "solo lectura",
      "registro de accesos",
      "marcar una receta como despachada",
      "habilitación de Salud Pública (MISPAS)",
      "Registro Mercantil",
      "RNC",
      "no se borran ni se editan",
      "normativa de salud dominicana",
      "datos sensibles",
      "Códigos de reclamo y recuperación",
      "receta que despachó es anulada",
    ]) {
      assert.ok(text.includes(needle), `missing: ${needle}`);
    }
  });

  it("never names the payment processor (Stripe): card data is handled by the processor, never stored", () => {
    const src = readFileSync(new URL("./PrivacyPage.tsx", import.meta.url), "utf8");
    assert.doesNotMatch(src, /stripe/i);
    assert.doesNotMatch(html, /stripe/i);
    const text = html.replace(/\s+/g, " ");
    assert.ok(text.includes("procesador de pagos"));
    assert.ok(text.includes("nunca recibe ni guarda los datos de tu tarjeta"));
  });

  it("names Mateo & Co., S.R.L. as operator with its domicilio, without an RNC number", () => {
    assert.doesNotMatch(html, /RNC \d/);
    assert.match(html, /DoctoresRD es operado por <strong>Mateo &amp; Co\., S\.R\.L\.<\/strong>/);
    assert.match(html, /con domicilio en Los Jardines Metropolitanos, Callejón 10, Casa 9, Santiago/);
  });

  it("describes terms acceptance records, re-acceptance and links /terminos", () => {
    const text = html.replace(/\s+/g, " ");
    assert.ok(text.includes("«Acepto los Términos de uso y la Política de privacidad»"));
    assert.ok(text.includes("Guardamos qué versión aceptaste y la fecha y hora"));
    assert.ok(text.includes("te pediremos que leas y aceptes la nueva versión"));
    assert.match(html, /href="\/terminos"/);
  });

  it("consent note links to /privacidad", () => {
    const note = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(I18nProvider, null, createElement(PrivacyConsentNote)))
    );
    assert.match(note, /Al continuar aceptas la/);
    assert.match(note, /href="\/privacidad"/);
  });

  it("is routed (prerendered public route) and served by Vercel", () => {
    const routes = readFileSync(new URL("../seo/routes.tsx", import.meta.url), "utf8");
    assert.match(routes, /path="privacidad" element={<PrivacyRoute \/>}/);
    assert.match(routes, /return <PrivacyPage \/>;/);
    const vercel = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8"));
    const rewrites = vercel.rewrites as { source: string; destination: string }[];
    assert.ok(rewrites.some((r) => r.source === "/privacidad" && r.destination === "/privacidad/index.html"));
    assert.ok(rewrites.some((r) => r.source === "/((?!api/).*)" && r.destination === "/app.html"));
  });
});
