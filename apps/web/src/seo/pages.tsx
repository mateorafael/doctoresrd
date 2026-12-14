/**
 * Public, indexable SEO pages: /especialidades, /especialidades/:slug and
 * /especialidades/:slug/:city. Prerendered at build
 * (scripts/prerender.mjs) and hydrated with live data in the browser.
 */
import { useEffect, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import { FREE_MODE } from "../utils/freeMode";
import { SPECIALTY_CATALOG } from "../../../../packages/shared/src/specialtiesCatalog";
import { CITY_BY_SLUG, cityRadiusKm, type CitySeo } from "./cities";
import { CITY_GUIDES, cityGuide, FIRST_VISIT_TIPS, isFeaturedCitySpecialty, nearbyDistances } from "./cityGuides";
import {
  cityHubH1,
  cityHubMeta,
  featuredSpecialties,
  otherCities,
  relatedSpecialties,
  specialtiesIndexMeta,
  specialtyFaqs,
  specialtyH1,
  specialtyIntro,
  specialtyMeta,
  type SeoDoctor,
} from "./content";
import { FaqList } from "./FaqList";
import { SeoDoctorCard } from "./SeoDoctorCard";
import { SPECIALTIES_SEO, SPECIALTY_BY_SLUG, specialtyPath, type SpecialtySeo } from "./specialties";
import { useInitialSeoData, useSeo } from "./useSeo";

type SpecialtyPageData = { doctors: SeoDoctor[] };

/** Specialties featured in at least one city guide (they link to the city pages from the country page). */
const FEATURED_SLUGS = new Set(Object.values(CITY_GUIDES).flatMap((g) => g.featured));

/** Keep only the public fields the SEO pages render (smaller embedded JSON). */
export function toSeoDoctor(d: SeoDoctor): SeoDoctor {
  return {
    id: d.id,
    name: d.name,
    gender: d.gender ?? null,
    specialtyId: d.specialtyId,
    specialtyName: d.specialtyName,
    specialtyNameEs: d.specialtyNameEs,
    subspecialtyNameEs: d.subspecialtyNameEs,
    locationLabel: d.locationLabel,
    photoUrl: d.photoUrl,
    ratingsAvg: d.ratingsAvg,
    ratingsCount: d.ratingsCount,
  };
}

/** Breadcrumbs. */
function Breadcrumbs({ items }: { items: { name: string; path?: string }[] }) {
  return (
    <nav aria-label="Ruta de navegación" className="seo-breadcrumbs">
      <ol>
        {items.map((it, i) => (
          <li key={i}>
            {it.path ? <Link to={it.path}>{it.name}</Link> : <span aria-current="page">{it.name}</span>}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Links to specialty pages. */
function SpecialtyLinks({ items, city }: { items: SpecialtySeo[]; city?: CitySeo }) {
  return (
    <ul className="seo-link-grid">
      {items.map((s) => (
        <li key={s.slug}>
          <Link to={specialtyPath(s, city?.slug)}>{city ? `${s.plural} en ${city.name}` : s.plural}</Link>
          <span className="muted small">{s.name}</span>
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------ Specialties index */

export function SpecialtiesIndexPage() {
  useSeo(specialtiesIndexMeta());
  return (
    <div className="page seo-page">
      <Breadcrumbs items={[{ name: "Inicio", path: "/" }, { name: "Especialidades" }]} />
      <h1>Especialidades médicas en República Dominicana</h1>
      <p className="seo-lead">
        Elige la especialidad que necesitas para ver qué trata, cuándo consultar y qué médicos atienden en tu
        ciudad. Todas las citas se pueden reservar en línea en DoctoresRD.
      </p>
      <section className="seo-section" aria-labelledby="por-ciudad">
        <h2 id="por-ciudad">Médicos por ciudad</h2>
        <div className="seo-city-cards">
          {Object.values(CITY_GUIDES).map((g) => {
            const city = CITY_BY_SLUG[g.citySlug];
            return (
              <div key={g.citySlug} className="card">
                <h3>
                  <Link to={g.hubPath}>Médicos en {city.name}</Link>
                </h3>
                <ul className="seo-chips">
                  {featuredSpecialties(g)
                    .slice(0, 6)
                    .map((s) => (
                      <li key={s.slug}>
                        <Link to={specialtyPath(s, city.slug)}>{s.plural.replace(/ \(.*\)$/, "")} en {g.short}</Link>
                      </li>
                    ))}
                </ul>
              </div>
            );
          })}
        </div>
      </section>
      <h2>Todas las especialidades</h2>
      <ul className="seo-specialty-list">
        {SPECIALTIES_SEO.map((s) => (
          <li key={s.slug} className="card">
            <h2>
              <Link to={specialtyPath(s)}>{s.plural}</Link>
            </h2>
            <p className="muted small">{s.name}</p>
            <p>{s.summary}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* -------------------------------------------------------- Specialty page */

async function fetchLiveDoctors(spec: SpecialtySeo, city?: CitySeo): Promise<SeoDoctor[]> {
  if (!city) {
    const list = await api.searchDoctors({ specialty: spec.id });
    return list.filter((d) => d.specialtyId === spec.id).map(toSeoDoctor);
  }
  const seen = new Map<string, SeoDoctor>();
  for (const c of city.centers) {
    const list = await api.searchDoctors({
      specialty: spec.id,
      lat: c.lat,
      lng: c.lng,
      radiusKm: cityRadiusKm(city),
    });
    for (const d of list) if (d.specialtyId === spec.id && !seen.has(d.id)) seen.set(d.id, toSeoDoctor(d));
  }
  return [...seen.values()];
}

/** Specialty (and specialty + city) landing page. */
export function SpecialtyPage() {
  const { slug = "", city: citySlug } = useParams();
  const spec = SPECIALTY_BY_SLUG[slug];
  const city = citySlug ? CITY_BY_SLUG[citySlug] : undefined;
  const path = spec ? specialtyPath(spec, city?.slug) : "";
  const initial = useInitialSeoData<SpecialtyPageData>(path);
  const [doctors, setDoctors] = useState<SeoDoctor[] | null>(initial?.doctors ?? null);

  useEffect(() => {
    if (!spec || (citySlug && !city)) return;
    let cancelled = false;
    setDoctors(initial?.doctors ?? null);
    fetchLiveDoctors(spec, city)
      .then((list) => {
        if (!cancelled) setDoctors(list);
      })
      .catch(() => {
        if (!cancelled) setDoctors((prev) => prev ?? []);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, citySlug]);

  const list = doctors ?? [];
  useSeo(spec && (!citySlug || city) ? specialtyMeta({ spec, city, doctors: list }) : null);

  if (!spec) return <Navigate to="/especialidades" replace />;
  if (citySlug && !city) return <Navigate to={specialtyPath(spec)} replace />;

  const subspecialties = SPECIALTY_CATALOG.find((c) => c.id === spec.id)?.subspecialties.map((x) => x.nameEs) ?? [];
  const guide = city ? cityGuide(city.slug) : undefined;
  const localTips = city && guide && isFeaturedCitySpecialty(city.slug, spec.slug) ? FIRST_VISIT_TIPS[spec.slug] : undefined;
  const h1 = specialtyH1(spec, city);
  const intro = specialtyIntro(spec, city);
  const faqs = specialtyFaqs(spec, city);
  const crumbs: { name: string; path?: string }[] = [
    { name: "Inicio", path: "/" },
    { name: "Especialidades", path: "/especialidades" },
  ];
  if (city) crumbs.push({ name: spec.name, path: specialtyPath(spec) }, { name: city.name });
  else crumbs.push({ name: spec.name });

  return (
    <div className="page seo-page">
      <Breadcrumbs items={crumbs} />
      <h1>{h1}</h1>
      {intro.map((p, i) => (
        <p key={i} className={i === 0 ? "seo-lead" : undefined}>
          {p}
        </p>
      ))}
      <p className="seo-cta">
        <Link to="/" className="btn btn-primary">
          Buscar {spec.plural.toLowerCase()} cerca de mí
        </Link>
      </p>

      <section className="seo-section" aria-labelledby="medicos">
        <h2 id="medicos">
          {spec.plural} {city ? `en ${city.name}` : "en DoctoresRD"}
        </h2>
        {doctors === null ? (
          <p className="muted">Cargando especialistas…</p>
        ) : list.length > 0 ? (
          <ul className="doctor-list" data-testid="seo-doctor-list">
            {list.map((d) => (
              <li key={d.id}>
                <SeoDoctorCard d={d} />
              </li>
            ))}
          </ul>
        ) : (
          <div className="card seo-empty" data-testid="seo-empty">
            <p>
              <strong>
                Todavía no hay {spec.plural.toLowerCase()} publicados en DoctoresRD
                {city ? ` con consultorio en ${city.name}` : ""}.
              </strong>{" "}
              Estamos sumando especialistas cada semana.
            </p>
            <ul>
              <li>
                Usa el <Link to="/">buscador con tu ubicación</Link> para ver médicos cercanos de otras especialidades.
              </li>
              {city ? (
                <li>
                  Consulta <Link to={specialtyPath(spec)}>{spec.plural.toLowerCase()} en todo el país</Link>
                  {guide ? (
                    <>
                      {" "}o mira las <Link to={guide.hubPath}>especialidades y centros de salud en {guide.short}</Link>
                    </>
                  ) : null}
                  .
                </li>
              ) : null}
              <li>
                ¿Eres {spec.m === spec.f ? spec.m : `${spec.m} o ${spec.f}`}?{" "}
                <Link to="/login">Crea tu perfil{FREE_MODE ? " gratis" : ""} en DoctoresRD</Link> y recibe citas en línea.
              </li>
            </ul>
          </div>
        )}
      </section>

      {city && guide ? (
        <section className="seo-section" aria-labelledby="guia-local">
          <h2 id="guia-local">
            {spec.plural.replace(/ \(.*\)$/, "")} en {guide.short}: guía rápida
          </h2>
          <div className="seo-two-col">
            {localTips ? (
              <div>
                <h3>Antes de tu primera cita con un {spec.m}</h3>
                <ul>
                  {localTips.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div>
              <h3>Zonas y distancias</h3>
              <p>
                Zonas de {guide.short}: {city.areas.join(", ")}. Distancia desde el centro de {guide.short} (en línea recta):
              </p>
              <ul>
                {nearbyDistances(guide)
                  .filter((p) => !p.name.startsWith(city.name))
                  .map((p) => (
                    <li key={p.name}>
                      {p.name}: unos {p.km} km
                    </li>
                  ))}
              </ul>
            </div>
          </div>
          <p>
            Tu cita puede ser en un consultorio o con apoyo de una clínica u hospital cercano:{" "}
            <Link to={`/clinicas/${city.slug}`}>clínicas en {guide.short}</Link>,{" "}
            <Link to={`/hospitales/${city.slug}`}>hospitales en {guide.short}</Link> y la{" "}
            <Link to={guide.hubPath}>guía de médicos en {city.name}</Link>.
          </p>
        </section>
      ) : null}

      <section className="seo-section seo-two-col">
        <div>
          <h2>¿Qué trata un {spec.m}?</h2>
          <ul>
            {spec.treats.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
        <div>
          <h2>¿Cuándo consultar?</h2>
          <ul>
            {spec.whenToSee.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      </section>
      {subspecialties.length > 0 ? (
        <section className="seo-section" aria-labelledby="subespecialidades">
          <h2 id="subespecialidades">Subespecialidades de {spec.name.toLowerCase()}</h2>
          <p>
            Algunos {spec.plural.toLowerCase().replace(/ \(.*\)$/, "")} se forman además en áreas específicas. En
            DoctoresRD puedes filtrar por subespecialidad:
          </p>
          <ul className="seo-chips seo-chips--plain">
            {subspecialties.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="muted small seo-disclaimer">
        Información educativa; no sustituye la evaluación de un profesional de la salud. Ante una emergencia, llama
        al 9-1-1.
      </p>

      <FaqList faqs={faqs} />

      {!city && FEATURED_SLUGS.has(spec.slug) ? (
        <section className="seo-section" aria-labelledby="ciudades-guia">
          <h2 id="ciudades-guia">{spec.plural.replace(/ \(.*\)$/, "")} en las principales ciudades</h2>
          <ul className="seo-link-grid">
            {Object.values(CITY_GUIDES).map((g) => (
              <li key={g.citySlug}>
                <Link to={specialtyPath(spec, g.citySlug)}>
                  {spec.plural} en {CITY_BY_SLUG[g.citySlug].name}
                </Link>
                <span className="muted small">
                  <Link to={g.hubPath}>Médicos en {g.short}</Link>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="seo-section" aria-labelledby="ciudades">
        <h2 id="ciudades">
          {spec.plural} en otras ciudades
        </h2>
        <ul className="seo-chips">
          {otherCities(city).map((c) => (
            <li key={c.slug}>
              <Link to={specialtyPath(spec, c.slug)}>{c.name}</Link>
            </li>
          ))}
          {city ? (
            <li>
              <Link to={specialtyPath(spec)}>Todo el país</Link>
            </li>
          ) : null}
        </ul>
      </section>

      {city && guide ? (
        <section className="seo-section" aria-labelledby="mas-en-ciudad">
          <h2 id="mas-en-ciudad">Más especialidades en {guide.short}</h2>
          <SpecialtyLinks
            items={featuredSpecialties(guide)
              .filter((x) => x.slug !== spec.slug)
              .slice(0, 8)}
            city={city}
          />
        </section>
      ) : null}

      <section className="seo-section" aria-labelledby="relacionadas">
        <h2 id="relacionadas">Especialidades relacionadas</h2>
        <SpecialtyLinks items={relatedSpecialties(spec)} city={city} />
        <p>
          <Link to="/especialidades">Ver todas las especialidades</Link>
        </p>
      </section>
    </div>
  );
}


/* ----------------------------------------------------------- City hub */

/** /medicos/:city — hub of a city: specialties, doctors, clinics and hospitals, zones, FAQ. */
export function CityHubPage() {
  const { city: citySlug = "" } = useParams();
  const city = CITY_BY_SLUG[citySlug];
  const guide = cityGuide(citySlug);
  const path = guide?.hubPath ?? "";
  const initial = useInitialSeoData<SpecialtyPageData>(path);
  const [doctors, setDoctors] = useState<SeoDoctor[] | null>(initial?.doctors ?? null);

  useEffect(() => {
    if (!city || !guide) return;
    let cancelled = false;
    setDoctors(initial?.doctors ?? null);
    (async () => {
      const seen = new Map<string, SeoDoctor>();
      for (const c of city.centers) {
        const list = await api.searchDoctors({ lat: c.lat, lng: c.lng, radiusKm: cityRadiusKm(city) });
        for (const d of list) if (!seen.has(d.id)) seen.set(d.id, toSeoDoctor(d));
      }
      return [...seen.values()];
    })()
      .then((list) => {
        if (!cancelled) setDoctors(list);
      })
      .catch(() => {
        if (!cancelled) setDoctors((prev) => prev ?? []);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [citySlug]);

  const list = doctors ?? [];
  useSeo(city && guide ? cityHubMeta(city, list) : null);
  if (!city || !guide) return <Navigate to="/especialidades" replace />;

  const others = Object.values(CITY_GUIDES).filter((g) => g.citySlug !== guide.citySlug);
  const distances = nearbyDistances(guide).filter((p) => !p.name.startsWith(city.name));
  return (
    <div className="page seo-page">
      <Breadcrumbs items={[{ name: "Inicio", path: "/" }, { name: cityHubH1(city) }]} />
      <h1>{cityHubH1(city)}</h1>
      {guide.hubLead.map((p, i) => (
        <p key={i} className={i === 0 ? "seo-lead" : undefined}>
          {p}
        </p>
      ))}
      <p className="seo-cta">
        <Link to="/" className="btn btn-primary">
          Buscar médicos cerca de mí
        </Link>
      </p>

      <section className="seo-section" aria-labelledby="hub-especialidades">
        <h2 id="hub-especialidades">Especialidades más buscadas en {guide.short}</h2>
        <SpecialtyLinks items={featuredSpecialties(guide)} city={city} />
        <p>
          <Link to="/especialidades">Ver todas las especialidades</Link>
        </p>
      </section>

      <section className="seo-section" aria-labelledby="hub-medicos">
        <h2 id="hub-medicos">Médicos con consultorio en {guide.short}</h2>
        {doctors === null ? (
          <p className="muted">Cargando especialistas…</p>
        ) : list.length > 0 ? (
          <ul className="doctor-list" data-testid="seo-doctor-list">
            {list.map((d) => (
              <li key={d.id}>
                <SeoDoctorCard d={d} />
              </li>
            ))}
          </ul>
        ) : (
          <div className="card seo-empty" data-testid="seo-empty">
            <p>
              <strong>Todavía no hay médicos con consultorio en {city.name} publicados en DoctoresRD.</strong> Estamos abriendo la
              red en {guide.short} y solo mostramos médicos con exequátur verificado.
            </p>
            <ul>
              <li>
                Elige una especialidad arriba para ver qué trata, cómo prepararte y los perfiles apenas estén disponibles.
              </li>
              <li>
                ¿Eres médico en {guide.short}?{" "}
                <Link to="/login">Crea tu perfil{FREE_MODE ? " gratis" : ""} en DoctoresRD</Link> y recibe citas en línea.
              </li>
            </ul>
          </div>
        )}
      </section>

      <section className="seo-section" aria-labelledby="hub-centros">
        <h2 id="hub-centros">Clínicas y hospitales en {guide.short}</h2>
        <ul className="seo-link-grid">
          <li>
            <Link to={`/clinicas/${city.slug}`}>Clínicas en {city.name}</Link>
            <span className="muted small">Servicios, ARS y horarios</span>
          </li>
          <li>
            <Link to={`/hospitales/${city.slug}`}>Hospitales en {city.name}</Link>
            <span className="muted small">Emergencia, laboratorio e imágenes</span>
          </li>
        </ul>
        {guide.facilities.length > 0 ? (
          <>
            <h3>Centros de salud conocidos de {guide.short}</h3>
            <ul>
              {guide.facilities.map((f) => (
                <li key={f.name}>
                  {f.name} <span className="muted">({f.type})</span>
                </li>
              ))}
            </ul>
            <p className="muted small">
              Referencias de la ciudad, no afiliadas a DoctoresRD ni recomendadas por nosotros. Las clínicas y hospitales que
              se registren en DoctoresRD aparecen en las páginas de arriba.
            </p>
          </>
        ) : null}
      </section>

      <section className="seo-section seo-two-col" aria-labelledby="hub-zonas">
        <div>
          <h2 id="hub-zonas">Zonas que cubre</h2>
          <p>
            Médicos con un consultorio a menos de {city.radiusKm} km del centro de {guide.short}:
          </p>
          <ul className="seo-chips">
            {[...guide.neighborhoods, ...city.areas.filter((a) => !guide.neighborhoods.includes(a))].map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </div>
        <div>
          <h2>Distancias desde {guide.short}</h2>
          <p className="muted small">En línea recta desde el centro, en kilómetros.</p>
          <ul>
            {distances.map((p) => (
              <li key={p.name}>
                {p.name}: unos {p.km} km
              </li>
            ))}
          </ul>
        </div>
      </section>

      <FaqList faqs={guide.hubFaqs} />

      <p className="muted small seo-disclaimer">
        Información educativa; no sustituye la evaluación de un profesional de la salud. Ante una emergencia, llama al 9-1-1.
      </p>

      {others.length > 0 ? (
        <section className="seo-section" aria-labelledby="hub-otras">
          <h2 id="hub-otras">Médicos en otras ciudades</h2>
          <ul className="seo-chips">
            {others.map((g) => (
              <li key={g.citySlug}>
                <Link to={g.hubPath}>{CITY_BY_SLUG[g.citySlug].name}</Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
