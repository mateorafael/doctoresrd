/**
 * No-JS HTML for a public doctor profile, served by the Vercel function (api/doctor.ts)
 * inside <div id="root"> so crawlers get real content; the React app replaces it on load.
 */
import { specialistLabel, type SeoDoctorProfile } from "./content.js";
import { escapeHtml as e } from "./meta.js";
import { SPECIALTY_BY_ID, specialtyPath } from "./specialties.js";

/** Static HTML body of a doctor page (for crawlers). */
export function renderDoctorHtml(d: SeoDoctorProfile): string {
  const s = SPECIALTY_BY_ID[d.specialtyId];
  const label = specialistLabel(d);
  const cap = label.charAt(0).toUpperCase() + label.slice(1);
  const locs = (d.locations ?? []).filter((l) => l.address || l.city || l.name);
  const crumbs = [
    `<li><a href="/">Inicio</a></li>`,
    s ? `<li><a href="/especialidades">Especialidades</a></li>` : "",
    s ? `<li><a href="${specialtyPath(s)}">${e(s.name)}</a></li>` : "",
    `<li><span aria-current="page">${e(d.name)}</span></li>`,
  ].join("");
  const photo = d.photoUrl
    ? `<img src="${e(d.photoUrl)}" alt="${e(d.name)}" width="96" height="96" style="border-radius:50%;object-fit:cover">`
    : "";
  const locations = locs.length
    ? `<section><h2>Consultorios</h2><ul>${locs
        .map(
          (l) =>
            `<li>${l.name ? `<strong>${e(l.name)}</strong><br>` : ""}${e([l.address, l.city].filter(Boolean).join(", "))}${
              l.phone ? `<br>Tel.: ${e(l.phone)}` : ""
            }</li>`
        )
        .join("")}</ul></section>`
    : "";
  const langs = d.languages?.length
    ? `<section><h2>Idiomas</h2><p>${e(d.languages.join(", "))}</p></section>`
    : "";
  const rating =
    (d.ratingsCount ?? 0) > 0
      ? `<p>${e(String(d.ratingsCount))} ${d.ratingsCount === 1 ? "reseña" : "reseñas"} de pacientes</p>`
      : "";
  return `<div class="app-shell"><header class="site-header"><div class="header-inner"><a href="/" class="logo">DoctoresRD</a></div></header><main class="site-main"><div class="page seo-page seo-doctor-ssr"><nav aria-label="Ruta de navegación" class="seo-breadcrumbs"><ol>${crumbs}</ol></nav><article>${photo}<h1>${e(
    d.name
  )}</h1><p>${e(cap)}${d.subspecialtyNameEs ? ` · ${e(d.subspecialtyNameEs)}` : ""}${
    d.locationLabel ? ` · ${e(d.locationLabel)}` : ""
  }</p>${rating}${d.bio ? `<section><h2>Sobre ${e(d.name)}</h2><p>${e(d.bio)}</p></section>` : ""}${locations}${langs}<p><a class="btn btn-primary" href="/doctors/${encodeURIComponent(
    d.id
  )}/book" rel="nofollow">Reservar cita en línea</a></p>${
    s ? `<p><a href="${specialtyPath(s)}">Ver más ${e(s.plural.toLowerCase())} en República Dominicana</a></p>` : ""
  }</article></div></main></div>`;
}
