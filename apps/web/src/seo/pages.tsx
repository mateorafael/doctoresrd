/**
 * Public, indexable SEO pages: /especialidades, /especialidades/:slug and
 * /especialidades/:slug/:city, plus the homepage SEO block. Prerendered at build
 * (scripts/prerender.mjs) and hydrated with live data in the browser.
 */
import { useEffect, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import { FREE_MODE } from "../utils/freeMode";
import { SPECIALTY_CATALOG } from "../../../../packages/shared/src/specialtiesCatalog";
import { CITIES_SEO, CITY_BY_SLUG, cityRadiusMiles, type CitySeo } from "./cities";
import {
  HOME_FAQS,
  homeMeta,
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

export type SpecialtyPageData = { doctors: SeoDoctor[] };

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

/* ----------------------------------------------------------------- Home */

export function HomeSeoContent() {
  useSeo(homeMeta());
  const featured = ["spec-pediatrics", "spec-obgyn", "spec-cardiology", "spec-dermatology", "spec-neurology", "spec-psychiatry"];
  return (
    <div className="seo-home">
      <section className="seo-section seo-home__intro">
        <h2>Busca doctor en República Dominicana y agenda tu cita en línea</h2>
        <p>
          DoctoresRD te ayuda a encontrar médicos y especialistas en todo el país y a reservar citas médicas en
          línea, sin llamadas ni filas. Busca por especialidad, por nombre o por cercanía a tu ubicación, revisa
          el perfil de cada médico —formación, consultorios, idiomas y horarios— y elige el horario que mejor te
          convenga.
        </p>
        <p>
          ¿Necesitas un <Link to="/especialidades/pediatria">pediatra</Link>, un{" "}
          <Link to="/especialidades/ginecologia-obstetricia">ginecólogo</Link> o un{" "}
          <Link to="/especialidades/cardiologia/santo-domingo">cardiólogo en Santo Domingo</Link>? ¿Un{" "}
          <Link to="/especialidades/neurologia">neurólogo cerca de ti</Link> o un{" "}
          <Link to="/especialidades/odontologia/santiago">dentista en Santiago</Link>? Encuentra especialistas en Santo
          Domingo, Santiago, Punta Cana, La Romana, Puerto Plata y más ciudades de la República Dominicana.
        </p>
      </section>

      <section className="seo-section" aria-labelledby="como-funciona">
        <h2 id="como-funciona">Cómo funciona</h2>
        <ol className="seo-steps">
          <li>
            <strong>Busca</strong> por especialidad, nombre o cercanía.
          </li>
          <li>
            <strong>Compara</strong> perfiles, consultorios, idiomas y horarios disponibles.
          </li>
          <li>
            <strong>Reserva</strong> tu cita médica en línea y recibe la confirmación.
          </li>
        </ol>
      </section>

      <section className="seo-section" aria-labelledby="especialidades-populares">
        <h2 id="especialidades-populares">Especialidades más buscadas</h2>
        <SpecialtyLinks items={featured.map((id) => SPECIALTIES_SEO.find((s) => s.id === id)!).filter(Boolean)} />
      </section>

      <section className="seo-section" aria-labelledby="todas-especialidades">
        <h2 id="todas-especialidades">Todas las especialidades médicas</h2>
        <ul className="seo-chips">
          {SPECIALTIES_SEO.map((s) => (
            <li key={s.slug}>
              <Link to={specialtyPath(s)}>{s.name}</Link>
            </li>
          ))}
        </ul>
        <p>
          <Link to="/especialidades">Ver todas las especialidades y lo que trata cada una</Link>
        </p>
      </section>

      <section className="seo-section" aria-labelledby="ciudades">
        <h2 id="ciudades">Médicos por ciudad</h2>
        <ul className="seo-chips">
          {CITIES_SEO.map((c) => (
            <li key={c.slug}>
              <Link to={specialtyPath(SPECIALTY_BY_SLUG["medicina-general"], c.slug)}>Médicos en {c.name}</Link>
            </li>
          ))}
        </ul>
      </section>

      <FaqList faqs={HOME_FAQS} />
    </div>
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
      radiusMiles: cityRadiusMiles(city),
    });
    for (const d of list) if (d.specialtyId === spec.id && !seen.has(d.id)) seen.set(d.id, toSeoDoctor(d));
  }
  return [...seen.values()];
}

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
                Todavía no hay {spec.plural.toLowerCase()} {city ? `con consultorio en ${city.name}` : "publicados"} en
                DoctoresRD.
              </strong>{" "}
              Estamos sumando especialistas cada semana.
            </p>
            <ul>
              <li>
                Usa el <Link to="/">buscador con tu ubicación</Link> para ver médicos cercanos de otras especialidades.
              </li>
              {city ? (
                <li>
                  Consulta <Link to={specialtyPath(spec)}>{spec.plural.toLowerCase()} en todo el país</Link>.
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
