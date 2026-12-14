/**
 * Page-level SEO builders (titles, descriptions, FAQ, JSON-LD) for the public pages.
 * Pure module shared by client, prerender and the Vercel functions.
 */
import { CITIES_SEO, type CitySeo } from "./cities.js";
import { cityGuide, FIRST_VISIT_TIPS, isFeaturedCitySpecialty, nearbyDistances, type CityGuide } from "./cityGuides.js";
import { clip, INDEX_ROBOTS, NOINDEX_ROBOTS, type JsonLd, type SeoMeta } from "./meta.js";
import {
  absoluteUrl,
  COUNTRY_NAME,
  DEFAULT_DESCRIPTION,
  doctorPath,
  ICON_PATH,
  LEGAL_NAME,
  LOGO_PATH,
  SITE_LANG,
  SITE_NAME,
  SITE_URL,
} from "./site.js";
import { genderPair, SPECIALTIES_SEO, SPECIALTY_BY_ID, SPECIALTY_BY_SLUG, specialtyPath, type SpecialtySeo } from "./specialties.js";

/** Public doctor fields the SEO pages use (subset of PublicDoctorSummary / DoctorProfile). */
export type SeoDoctor = {
  id: string;
  name: string;
  gender?: "female" | "male" | null;
  specialtyId: string;
  specialtyName?: string;
  specialtyNameEs?: string;
  subspecialtyNameEs?: string;
  locationLabel?: string;
  photoUrl?: string;
  ratingsAvg?: number;
  ratingsCount?: number;
  verificationStatus?: string;
};

/** Doctor data for SEO. */
export type SeoDoctorProfile = SeoDoctor & {
  bio?: string;
  languages?: string[];
  websiteUrl?: string;
  instagramUrl?: string;
  locations?: {
    id?: string;
    name?: string;
    address?: string;
    city?: string;
    lat?: number;
    lng?: number;
    phone?: string;
  }[];
};

/** FAQ item. */
export type Faq = { q: string; a: string };

const ORG_ID = `${SITE_URL}/#organization`;
const WEBSITE_ID = `${SITE_URL}/#website`;

/** Organization structured data. */
export function organizationLd(): JsonLd {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": ORG_ID,
    name: SITE_NAME,
    legalName: LEGAL_NAME,
    url: `${SITE_URL}/`,
    logo: { "@type": "ImageObject", url: absoluteUrl(ICON_PATH), width: 512, height: 512 },
    image: absoluteUrl(LOGO_PATH),
    description: DEFAULT_DESCRIPTION,
    areaServed: { "@type": "Country", name: COUNTRY_NAME, identifier: "DO" },
    address: { "@type": "PostalAddress", addressCountry: "DO" },
  };
}

/** WebSite structured data with search. */
export function websiteLd(): JsonLd {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": WEBSITE_ID,
    url: `${SITE_URL}/`,
    name: SITE_NAME,
    inLanguage: SITE_LANG,
    publisher: { "@id": ORG_ID },
    potentialAction: {
      "@type": "SearchAction",
      target: { "@type": "EntryPoint", urlTemplate: `${SITE_URL}/?q={search_term_string}` },
      "query-input": "required name=search_term_string",
    },
  };
}

/** Breadcrumb structured data. */
export function breadcrumbLd(items: { name: string; path: string }[]): JsonLd {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: it.name,
      item: absoluteUrl(it.path),
    })),
  };
}

/** FAQ structured data. */
export function faqLd(faqs: Faq[]): JsonLd {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  };
}

/** schema.org specialty URL. */
function schemaSpecialtyUrl(s: SpecialtySeo | undefined): string | undefined {
  return s?.schema ? `https://schema.org/${s.schema}` : undefined;
}

/** Lowercase specialist label for a doctor ("neuróloga" for a female neurologist). */
export function specialistLabel(d: Pick<SeoDoctor, "gender" | "specialtyId" | "specialtyNameEs" | "specialtyName">): string {
  const s = SPECIALTY_BY_ID[d.specialtyId];
  if (!s) return (d.specialtyNameEs ?? d.specialtyName ?? "médico").toLowerCase();
  if (d.gender === "female") return s.f;
  if (d.gender === "male") return s.m;
  return s.name.toLowerCase();
}

/* ------------------------------------------------------------------ Home */

export function homeMeta(): SeoMeta {
  return {
    title: "DoctoresRD – Busca doctor y haz tu cita médica en línea en RD",
    description: DEFAULT_DESCRIPTION,
    canonical: "/",
    jsonLd: [organizationLd(), websiteLd()],
  };
}

/* ------------------------------------------------------- Specialties index */

export function specialtiesIndexMeta(): SeoMeta {
  return {
    title: "Especialidades médicas en República Dominicana | DoctoresRD",
    description: clip(
      `Explora ${SPECIALTIES_SEO.length} especialidades médicas y encuentra especialistas en República Dominicana: pediatras, ginecólogos, cardiólogos, dermatólogos, neurólogos y más. Agenda tu cita en línea.`
    ),
    canonical: "/especialidades",
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: "Especialidades médicas en República Dominicana",
        url: absoluteUrl("/especialidades"),
        inLanguage: SITE_LANG,
        isPartOf: { "@id": WEBSITE_ID },
        hasPart: SPECIALTIES_SEO.map((s) => ({
          "@type": "MedicalWebPage",
          name: `${s.plural} en República Dominicana`,
          url: absoluteUrl(specialtyPath(s)),
        })),
      },
      breadcrumbLd([
        { name: "Inicio", path: "/" },
        { name: "Especialidades", path: "/especialidades" },
      ]),
    ],
  };
}

/* ------------------------------------------------------- Specialty (+ city) */

export function placeName(city?: CitySeo): string {
  return city ? city.name : COUNTRY_NAME;
}

/** H1 of a specialty page. */
export function specialtyH1(s: SpecialtySeo, city?: CitySeo): string {
  return `${s.plural} en ${placeName(city)}`;
}

/** FAQs of a specialty page. */
export function specialtyFaqs(s: SpecialtySeo, city?: CitySeo): Faq[] {
  const where = city ? `en ${city.name}` : "cerca de mí";
  const lc = (x: string) => x.charAt(0).toLowerCase() + x.slice(1);
  const faqs: Faq[] = [
    {
      q: `¿Qué hace un ${s.m}?`,
      a: `${s.summary} Entre los motivos de consulta más comunes están: ${s.treats.slice(0, 4).map(lc).join("; ")}.`,
    },
    {
      q: `¿Cuándo debo ir al ${s.m}?`,
      a: `Considera una cita si: ${s.whenToSee.map(lc).join("; ")}. Ante síntomas graves o repentinos, llama al 9-1-1.`,
    },
    {
      q: `¿Cómo encuentro un ${s.m} ${where}?`,
      a: city
        ? `En esta página verás los ${s.plural.toLowerCase()} de DoctoresRD con consultorio en ${city.name} y alrededores (${city.areas.slice(0, 3).join(", ")}). También puedes usar el buscador con tu ubicación para ordenar los resultados por distancia.`
        : `Usa el buscador de DoctoresRD con tu ubicación activada y elige "${s.name}": verás primero los consultorios más cercanos. También puedes elegir tu ciudad en esta página.`,
    },
    {
      q: `¿Puedo agendar una cita con un ${s.m} en línea?`,
      a: `Sí. Abre el perfil del ${genderPair(s)}, revisa sus consultorios y horarios disponibles y reserva tu cita en línea en DoctoresRD.`,
    },
    {
      q: `¿Necesito una referencia para ver a un ${s.m}?`,
      a: "En la consulta privada normalmente puedes pedir cita directamente. Algunas ARS (seguros de salud) pueden pedir una referencia o autorización para cubrir la consulta o los estudios, así que confirma con tu seguro antes de ir.",
    },
  ];
  const guide = city ? cityGuide(city.slug) : undefined;
  if (city && guide) faqs.push(...cityFaqs(s, city, guide));
  return faqs;
}

/** Lowercase plural without the parenthetical alias ("odontólogos"). */
export function pluralLc(s: SpecialtySeo): string {
  return s.plural.toLowerCase().replace(/ \(.*\)$/, "");
}

/** A natural way people search for this specialist (first alias without "cerca de mí"). */
export function localPhrase(s: SpecialtySeo): string {
  return s.aka.find((a) => !/cerca de m/i.test(a)) ?? s.m;
}

/** Extra, city-specific FAQs for cities with a local guide. */
function cityFaqs(s: SpecialtySeo, city: CitySeo, g: CityGuide): Faq[] {
  const near = nearbyDistances(g)
    .filter((p) => p.name !== city.name && !p.name.startsWith(city.name))
    .slice(0, 4)
    .map((p) => `${p.name} (unos ${p.km} km en línea recta)`)
    .join(", ");
  const tips = FIRST_VISIT_TIPS[s.slug];
  const out: Faq[] = [
    {
      q: `¿Hay ${pluralLc(s)} en ${g.short} en DoctoresRD?`,
      a: `En esta página aparecen los ${pluralLc(s)} con consultorio en ${city.name} que ya publicaron su perfil verificado en DoctoresRD (exequátur al día). La lista crece cada semana: si todavía no ves a nadie, vuelve pronto o consulta los ${pluralLc(s)} de todo el país. Los resultados se ordenan por distancia, siempre en kilómetros.`,
    },
  ];
  if (tips) {
    out.push({
      q: `¿Cómo me preparo para mi primera cita con un ${s.m} en ${g.short}?`,
      a: `${tips.join(" ")} Con eso la consulta rinde más y el ${s.m} puede darte una respuesta más completa.`,
    });
  }
  out.push({
    q: `¿Qué zonas de ${g.short} cubre esta lista?`,
    a: `Aparecen los ${pluralLc(s)} con un consultorio a menos de ${city.radiusKm} km del centro de ${city.name}: ${city.areas.join(", ")}. Si vienes de ${near}, usa el buscador con tu ubicación para ordenar por distancia.`,
  });
  return out;
}

/** Intro paragraphs. */
export function specialtyIntro(s: SpecialtySeo, city?: CitySeo): string[] {
  const aka = s.aka.slice(0, 3).map((a) => `«${a}»`).join(", ");
  const p1 = city
    ? `Encuentra ${s.plural.toLowerCase()} con consultorio en ${city.name} (${city.province}) y agenda tu cita en línea. ${city.blurb}`
    : `Encuentra ${s.plural.toLowerCase()} en República Dominicana y agenda tu cita en línea en DoctoresRD. Compara perfiles, consultorios y horarios disponibles en Santo Domingo, Santiago y el resto del país.`;
  const p2 = `${s.summary} Si buscas ${aka}, aquí puedes encontrar un ${genderPair(s)} ${city ? `en ${city.name}` : "cerca de ti"}.`;
  const g = city ? cityGuide(city.slug) : undefined;
  if (city && g && isFeaturedCitySpecialty(city.slug, s.slug)) {
    const p3 = `También lo encuentras como «${localPhrase(s)} en ${g.short}». DoctoresRD muestra a los ${pluralLc(s)} con consultorio a menos de ${city.radiusKm} km del centro de ${city.name} (${city.areas.slice(0, 3).join(", ")} y alrededores); las distancias se indican siempre en kilómetros.`;
    return [p1, p2, p3];
  }
  return [p1, p2];
}

/** Specialty page input. */
export type SpecialtyPageInput = {
  spec: SpecialtySeo;
  city?: CitySeo;
  doctors: SeoDoctor[];
};

/**
 * City pages are indexable when they list at least one doctor, or when the city has a local
 * guide and the specialty is one of its featured ones (those pages carry unique local copy:
 * first-visit checklist, zones with distances in km, FAQ, links to the city hub). Everything
 * else stays noindex so thin doorway pages never reach Google.
 */
export function specialtyIndexable(input: SpecialtyPageInput): boolean {
  if (!input.city) return true;
  return input.doctors.length > 0 || isFeaturedCitySpecialty(input.city.slug, input.spec.slug);
}

/** Meta of a specialty page. */
export function specialtyMeta(input: SpecialtyPageInput): SeoMeta {
  const { spec: s, city, doctors } = input;
  const path = specialtyPath(s, city?.slug);
  const h1 = specialtyH1(s, city);
  const count = doctors.length;
  const title = city
    ? `${s.plural} en ${city.name} – Cita en línea | ${SITE_NAME}`
    : `${s.plural} en República Dominicana – Cita en línea | ${SITE_NAME}`;
  const countText = count > 0 ? `${count} ${count === 1 ? "especialista" : "especialistas"} disponibles. ` : "";
  const guide = city ? cityGuide(city.slug) : undefined;
  const featured = Boolean(city && guide && isFeaturedCitySpecialty(city.slug, s.slug));
  const description = clip(
    city
      ? featured && count === 0
        ? `${s.plural} en ${city.name}: ${localPhrase(s)} en ${guide!.short}, cómo elegir y cómo reservar tu cita en línea. ${s.summary}`
        : `${countText}Encuentra un ${genderPair(s)} en ${city.name} y agenda tu cita en línea. ${s.summary}`
      : `${countText}¿Buscas un ${s.m} cerca de ti? Encuentra ${s.plural.toLowerCase()} en República Dominicana y agenda tu cita en línea. ${s.summary}`
  );
  const faqs = specialtyFaqs(s, city);
  const crumbs = [
    { name: "Inicio", path: "/" },
    { name: "Especialidades", path: "/especialidades" },
    { name: s.name, path: specialtyPath(s) },
  ];
  if (city) crumbs.push({ name: city.name, path });
  const medicalSpecialty = schemaSpecialtyUrl(s);
  const page: JsonLd = {
    "@context": "https://schema.org",
    "@type": "MedicalWebPage",
    "@id": `${absoluteUrl(path)}#webpage`,
    url: absoluteUrl(path),
    name: h1,
    description,
    inLanguage: SITE_LANG,
    isPartOf: { "@id": WEBSITE_ID },
    audience: { "@type": "Patient" },
    about: {
      "@type": "MedicalSpecialty",
      name: s.name,
      ...(medicalSpecialty ? { sameAs: medicalSpecialty } : {}),
    },
    ...(medicalSpecialty ? { specialty: medicalSpecialty } : {}),
    spatialCoverage: city
      ? { "@type": "City", name: city.name, containedInPlace: { "@type": "Country", name: COUNTRY_NAME } }
      : { "@type": "Country", name: COUNTRY_NAME },
  };
  const jsonLd: JsonLd[] = [page, breadcrumbLd(crumbs), faqLd(faqs)];
  if (count > 0) {
    jsonLd.push({
      "@context": "https://schema.org",
      "@type": "ItemList",
      name: h1,
      numberOfItems: count,
      itemListElement: doctors.slice(0, 50).map((d, i) => ({
        "@type": "ListItem",
        position: i + 1,
        url: absoluteUrl(doctorPath(d)),
        name: d.name,
      })),
    });
  }
  return {
    title,
    description,
    canonical: path,
    robots: specialtyIndexable(input) ? INDEX_ROBOTS : NOINDEX_ROBOTS,
    geo: city
      ? { placename: city.name, lat: city.centers[0].lat, lng: city.centers[0].lng }
      : undefined,
    jsonLd,
  };
}

/* ----------------------------------------------------------- City hub */

/** H1 of a city hub (/medicos/{city}). */
export function cityHubH1(city: CitySeo): string {
  return `Médicos y especialistas en ${city.name}`;
}

/** Featured specialties of a city guide, in display order. */
export function featuredSpecialties(g: CityGuide): SpecialtySeo[] {
  return g.featured.map((slug) => SPECIALTY_BY_SLUG[slug]).filter(Boolean);
}

/** schema.org City node used as areaServed / spatialCoverage. */
function cityNode(city: CitySeo): JsonLd {
  return {
    "@type": "City",
    name: city.name,
    geo: { "@type": "GeoCoordinates", latitude: city.centers[0].lat, longitude: city.centers[0].lng },
    containedInPlace: { "@type": "Country", name: COUNTRY_NAME },
  };
}

/** Meta of a city hub: title, description, JSON-LD (CollectionPage, Service, BreadcrumbList, FAQPage, ItemList). */
export function cityHubMeta(city: CitySeo, doctors: SeoDoctor[]): SeoMeta {
  const g = cityGuide(city.slug)!;
  const url = absoluteUrl(g.hubPath);
  const h1 = cityHubH1(city);
  const crumbs = [
    { name: "Inicio", path: "/" },
    { name: h1, path: g.hubPath },
  ];
  const page: JsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    "@id": `${url}#webpage`,
    url,
    name: h1,
    description: g.hubDescription,
    inLanguage: SITE_LANG,
    isPartOf: { "@id": WEBSITE_ID },
    about: cityNode(city),
    spatialCoverage: cityNode(city),
    hasPart: featuredSpecialties(g).map((s) => ({
      "@type": "MedicalWebPage",
      name: specialtyH1(s, city),
      url: absoluteUrl(specialtyPath(s, city.slug)),
    })),
  };
  const service: JsonLd = {
    "@context": "https://schema.org",
    "@type": "Service",
    name: `Reserva de citas médicas en línea en ${city.name}`,
    serviceType: "Citas médicas en línea",
    provider: { "@id": ORG_ID },
    areaServed: cityNode(city),
  };
  const jsonLd: JsonLd[] = [page, service, breadcrumbLd(crumbs), faqLd(g.hubFaqs)];
  if (doctors.length > 0) {
    jsonLd.push({
      "@context": "https://schema.org",
      "@type": "ItemList",
      name: h1,
      numberOfItems: doctors.length,
      itemListElement: doctors.slice(0, 50).map((d, i) => ({
        "@type": "ListItem",
        position: i + 1,
        url: absoluteUrl(doctorPath(d)),
        name: d.name,
      })),
    });
  }
  return {
    title: g.hubTitle,
    description: clip(g.hubDescription),
    canonical: g.hubPath,
    robots: INDEX_ROBOTS,
    geo: { placename: city.name, lat: city.centers[0].lat, lng: city.centers[0].lng },
    jsonLd,
  };
}

/** Other cities to link from a city page (all of them, current first excluded). */
export function otherCities(city?: CitySeo): CitySeo[] {
  return CITIES_SEO.filter((c) => c.slug !== city?.slug);
}

/** Related specialties for internal links (hand-picked clinical neighbours). */
const RELATED: Record<string, string[]> = {
  "spec-general": ["spec-family", "spec-internal", "spec-pediatrics"],
  "spec-family": ["spec-general", "spec-internal", "spec-pediatrics"],
  "spec-internal": ["spec-cardiology", "spec-endocrinology", "spec-nephrology"],
  "spec-pediatrics": ["spec-peds-surgery", "spec-allergy", "spec-family"],
  "spec-cardiology": ["spec-cardiac-surgery", "spec-internal", "spec-endocrinology"],
  "spec-dermatology": ["spec-allergy", "spec-plastic", "spec-rheumatology"],
  "spec-obgyn": ["spec-endocrinology", "spec-urology", "spec-nutrition"],
  "spec-neurology": ["spec-neurosurgery", "spec-psychiatry", "spec-rehab"],
  "spec-psychiatry": ["spec-psychology", "spec-neurology", "spec-geriatrics"],
  "spec-psychology": ["spec-psychiatry", "spec-pediatrics", "spec-family"],
  "spec-ophthalmology": ["spec-endocrinology", "spec-neurology", "spec-pediatrics"],
  "spec-ent": ["spec-allergy", "spec-pulmonology", "spec-pediatrics"],
  "spec-ortho": ["spec-rehab", "spec-sports", "spec-rheumatology"],
  "spec-urology": ["spec-nephrology", "spec-obgyn", "spec-oncology"],
  "spec-nephrology": ["spec-urology", "spec-internal", "spec-endocrinology"],
  "spec-endocrinology": ["spec-nutrition", "spec-internal", "spec-cardiology"],
  "spec-gastro": ["spec-surgery", "spec-nutrition", "spec-internal"],
  "spec-pulmonology": ["spec-allergy", "spec-ent", "spec-icu"],
  "spec-rheumatology": ["spec-ortho", "spec-rehab", "spec-internal"],
  "spec-oncology": ["spec-hematology", "spec-surgery", "spec-radiology"],
  "spec-hematology": ["spec-oncology", "spec-internal", "spec-pediatrics"],
  "spec-allergy": ["spec-pulmonology", "spec-dermatology", "spec-ent"],
  "spec-infectious": ["spec-internal", "spec-general", "spec-pulmonology"],
  "spec-geriatrics": ["spec-internal", "spec-neurology", "spec-rehab"],
  "spec-rehab": ["spec-ortho", "spec-neurology", "spec-sports"],
  "spec-sports": ["spec-ortho", "spec-rehab", "spec-nutrition"],
  "spec-emergency": ["spec-icu", "spec-general", "spec-surgery"],
  "spec-anesthesia": ["spec-surgery", "spec-icu", "spec-rehab"],
  "spec-surgery": ["spec-gastro", "spec-plastic", "spec-anesthesia"],
  "spec-plastic": ["spec-dermatology", "spec-surgery", "spec-ortho"],
  "spec-neurosurgery": ["spec-neurology", "spec-ortho", "spec-rehab"],
  "spec-cardiac-surgery": ["spec-cardiology", "spec-surgery", "spec-icu"],
  "spec-peds-surgery": ["spec-pediatrics", "spec-surgery", "spec-urology"],
  "spec-radiology": ["spec-oncology", "spec-ortho", "spec-obgyn"],
  "spec-pathology": ["spec-oncology", "spec-dermatology", "spec-hematology"],
  "spec-icu": ["spec-emergency", "spec-pulmonology", "spec-anesthesia"],
  "spec-nutrition": ["spec-endocrinology", "spec-gastro", "spec-sports"],
  "spec-dentistry": ["spec-ent", "spec-plastic", "spec-pediatrics"],
};

/** Related specialties. */
export function relatedSpecialties(s: SpecialtySeo): SpecialtySeo[] {
  return (RELATED[s.id] ?? []).map((id) => SPECIALTY_BY_ID[id]).filter(Boolean);
}

/* ---------------------------------------------------------------- Doctor */

export function doctorTitle(d: SeoDoctorProfile): string {
  const spec = specialistLabel(d);
  const specCap = spec.charAt(0).toUpperCase() + spec.slice(1);
  const place = doctorPlace(d);
  return `${d.name} – ${specCap}${place ? ` en ${place}` : ""} | ${SITE_NAME}`;
}

/** City-level place for titles: consultorio city, else the API's location label. */
export function doctorPlace(d: SeoDoctorProfile): string | undefined {
  const loc = d.locations?.[0];
  return loc?.city?.trim() || d.locationLabel?.trim() || undefined;
}

/** Meta description of a doctor. */
export function doctorDescription(d: SeoDoctorProfile): string {
  const spec = specialistLabel(d);
  const place = doctorPlace(d);
  const sub = d.subspecialtyNameEs ? ` (${d.subspecialtyNameEs})` : "";
  const bio = d.bio ? ` ${d.bio}` : "";
  return clip(
    `${d.name}, ${spec}${sub}${place ? ` en ${place}` : ""}. Consulta su perfil, consultorios y horarios, y agenda tu cita en línea en DoctoresRD.${bio}`
  );
}

/** Physician structured data. */
export function physicianLd(d: SeoDoctorProfile): JsonLd {
  const url = absoluteUrl(doctorPath(d));
  const s = SPECIALTY_BY_ID[d.specialtyId];
  const locs = (d.locations ?? []).filter((l) => l.address || l.city || l.lat != null);
  const primary = locs[0];
  const address = (l: NonNullable<SeoDoctorProfile["locations"]>[number]) => ({
    "@type": "PostalAddress",
    ...(l.address ? { streetAddress: l.address } : {}),
    ...(l.city ? { addressLocality: l.city } : {}),
    addressCountry: "DO",
  });
  const ld: JsonLd = {
    "@context": "https://schema.org",
    "@type": "Physician",
    "@id": `${url}#physician`,
    name: d.name,
    url,
    description: doctorDescription(d),
    ...(d.photoUrl ? { image: absoluteUrl(d.photoUrl) } : {}),
    ...(schemaSpecialtyUrl(s) ? { medicalSpecialty: schemaSpecialtyUrl(s) } : {}),
    ...(d.languages?.length ? { knowsLanguage: d.languages } : {}),
    areaServed: { "@type": "Country", name: COUNTRY_NAME, identifier: "DO" },
    address: primary ? address(primary) : { "@type": "PostalAddress", addressCountry: "DO" },
    ...(primary?.lat != null && primary?.lng != null
      ? { geo: { "@type": "GeoCoordinates", latitude: primary.lat, longitude: primary.lng } }
      : {}),
    ...(primary?.phone ? { telephone: primary.phone } : {}),
    isAcceptingNewPatients: true,
  };
  const sameAs = [d.websiteUrl, d.instagramUrl].filter((u): u is string => Boolean(u && /^https?:\/\//.test(u)));
  if (sameAs.length) ld.sameAs = sameAs;
  if (locs.length > 1) {
    ld.location = locs.map((l) => ({
      "@type": "MedicalClinic",
      ...(l.name ? { name: l.name } : {}),
      address: address(l),
      ...(l.lat != null && l.lng != null ? { geo: { "@type": "GeoCoordinates", latitude: l.lat, longitude: l.lng } } : {}),
    }));
  }
  // Google review snippets: only real, approved patient reviews (count > 0, valid 1–5 average).
  const count = d.ratingsCount ?? 0;
  const avg = d.ratingsAvg ?? 0;
  if (count > 0 && avg >= 1 && avg <= 5) {
    ld.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: Math.round(avg * 10) / 10,
      ratingCount: count,
      bestRating: 5,
      worstRating: 1,
    };
  }
  return ld;
}

/** Meta of a doctor page. */
export function doctorMeta(d: SeoDoctorProfile): SeoMeta {
  const s = SPECIALTY_BY_ID[d.specialtyId];
  const crumbs = [{ name: "Inicio", path: "/" }];
  if (s) {
    crumbs.push({ name: "Especialidades", path: "/especialidades" }, { name: s.name, path: specialtyPath(s) });
  }
  crumbs.push({ name: d.name, path: doctorPath(d) });
  const primary = d.locations?.find((l) => l.lat != null && l.lng != null);
  return {
    title: doctorTitle(d),
    description: doctorDescription(d),
    canonical: doctorPath(d),
    ogType: "profile",
    image: d.photoUrl ? absoluteUrl(d.photoUrl) : undefined,
    imageAlt: d.name,
    geo: doctorPlace(d)
      ? { placename: doctorPlace(d)!, lat: primary?.lat, lng: primary?.lng }
      : undefined,
    jsonLd: [physicianLd(d), breadcrumbLd(crumbs)],
  };
}

/* -------------------------------------------------------- Private / other */

export function termsMeta(): SeoMeta {
  return {
    title: "Términos de uso | DoctoresRD",
    description: "Condiciones para usar DoctoresRD en República Dominicana: cuentas, verificación de profesionales, expediente, recetas y responsabilidad.",
    canonical: "/terminos",
    jsonLd: [breadcrumbLd([{ name: "Inicio", path: "/" }, { name: "Términos de uso", path: "/terminos" }])],
  };
}

/** Meta of the privacy page. */
export function privacyMeta(): SeoMeta {
  return {
    title: "Política de privacidad | DoctoresRD",
    description: "Cómo DoctoresRD recopila, usa y protege tus datos personales y de salud en República Dominicana.",
    canonical: "/privacidad",
    jsonLd: [breadcrumbLd([{ name: "Inicio", path: "/" }, { name: "Privacidad", path: "/privacidad" }])],
  };
}

/* ------------------------------------------------------ Pagos y contacto */

export function paymentPolicyMeta(path: string, name: string, description: string): SeoMeta {
  return {
    title: `${name} | DoctoresRD`,
    description,
    canonical: path,
    jsonLd: [breadcrumbLd([{ name: "Inicio", path: "/" }, { name, path }])],
  };
}

/** Meta of the pricing page. */
export function pricingMeta(): SeoMeta {
  return {
    title: "Precios | DoctoresRD",
    description: "Precios de DoctoresRD: plan para médicos y Profesionales Auxiliares, en US$ con ITBIS (18%) incluido y desglosado. Farmacias, laboratorios, clínicas y hospitales gratis.",
    canonical: "/precios",
    jsonLd: [breadcrumbLd([{ name: "Inicio", path: "/" }, { name: "Precios", path: "/precios" }])],
  };
}

/** Meta of the contact page. */
export function contactMeta(): SeoMeta {
  return {
    title: "Contacto | DoctoresRD",
    description: "Datos de contacto de DoctoresRD: teléfono, correo y dirección en Santiago, República Dominicana.",
    canonical: "/contacto",
    jsonLd: [breadcrumbLd([{ name: "Inicio", path: "/" }, { name: "Contacto", path: "/contacto" }])],
  };
}
