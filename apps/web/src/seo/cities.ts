/**
 * Major Dominican cities for /especialidades/{slug}/{city}. Doctors are matched by
 * the coordinates of their consultorios (the API has no city filter): a doctor is
 * "in" a city when one of their consultorios is within `radiusKm` of a center.
 * Pure data module (shared with the prerender and Vercel functions).
 */
export type CitySeo = {
  slug: string;
  name: string;
  /** Province / region line for copy and PostalAddress.addressRegion. */
  province: string;
  centers: { lat: number; lng: number }[];
  radiusKm: number;
  /** One or two sentences of unique, factual local context. */
  blurb: string;
  /** Sectors / nearby towns people also search for. */
  areas: string[];
};

/** City landing pages. */
export const CITIES_SEO: CitySeo[] = [
  {
    slug: "santo-domingo",
    name: "Santo Domingo",
    province: "Distrito Nacional y provincia Santo Domingo",
    centers: [{ lat: 18.4861, lng: -69.9312 }],
    radiusKm: 25,
    blurb:
      "Santo Domingo, la capital, concentra la mayor oferta de consultorios, clínicas y hospitales del país, en el Distrito Nacional y en los municipios de Santo Domingo Este, Norte y Oeste.",
    areas: ["Distrito Nacional", "Piantini", "Naco", "Gazcue", "Santo Domingo Este", "Santo Domingo Norte", "Santo Domingo Oeste"],
  },
  {
    slug: "santiago",
    name: "Santiago de los Caballeros",
    province: "provincia Santiago, región del Cibao",
    centers: [{ lat: 19.4517, lng: -70.697 }],
    radiusKm: 18,
    blurb:
      "Santiago de los Caballeros, la segunda ciudad del país y centro de la región del Cibao, reúne centros de salud que atienden a pacientes de todo el norte dominicano.",
    areas: ["Los Jardines Metropolitanos", "Bella Vista", "Cerros de Gurabo", "Villa Olga", "Tamboril", "Villa González"],
  },
  {
    slug: "la-romana",
    name: "La Romana",
    province: "provincia La Romana, región Este",
    centers: [{ lat: 18.4273, lng: -68.9728 }],
    radiusKm: 15,
    blurb:
      "La Romana, ciudad turística e industrial del sureste, ofrece atención médica a residentes y visitantes de la zona de Casa de Campo y Bayahíbe.",
    areas: ["Casa de Campo", "Bayahíbe", "Villa Hermosa"],
  },
  {
    slug: "san-pedro-de-macoris",
    name: "San Pedro de Macorís",
    province: "provincia San Pedro de Macorís, región Este",
    centers: [{ lat: 18.4539, lng: -69.3086 }],
    radiusKm: 15,
    blurb:
      "San Pedro de Macorís, entre Santo Domingo y La Romana, da servicio médico a su provincia y a zonas costeras como Juan Dolio y Guayacanes.",
    areas: ["Juan Dolio", "Guayacanes", "Consuelo"],
  },
  {
    slug: "puerto-plata",
    name: "Puerto Plata",
    province: "provincia Puerto Plata, costa norte",
    centers: [{ lat: 19.7934, lng: -70.6884 }],
    radiusKm: 22,
    blurb:
      "Puerto Plata, en la costa norte, combina atención para residentes y turistas en la ciudad y en destinos cercanos como Sosúa y Cabarete.",
    areas: ["Sosúa", "Cabarete", "Playa Dorada", "Imbert"],
  },
  {
    slug: "punta-cana-higuey",
    name: "Punta Cana e Higüey",
    province: "provincia La Altagracia, región Este",
    centers: [
      { lat: 18.6150, lng: -68.7076 },
      { lat: 18.5601, lng: -68.3725 },
    ],
    radiusKm: 20,
    blurb:
      "La provincia La Altagracia une a Higüey, su capital, con el polo turístico de Punta Cana y Bávaro, donde vive y trabaja una población creciente que necesita médicos todo el año.",
    areas: ["Punta Cana", "Bávaro", "Verón", "Higüey", "Cap Cana"],
  },
  {
    slug: "san-cristobal",
    name: "San Cristóbal",
    province: "provincia San Cristóbal, región Sur",
    centers: [{ lat: 18.4167, lng: -70.1 }],
    radiusKm: 15,
    blurb:
      "San Cristóbal, a pocos kilómetros al oeste de la capital, es una de las provincias más pobladas y cuenta con consultorios en la ciudad y municipios vecinos como Haina.",
    areas: ["Bajos de Haina", "Villa Altagracia", "Nigua"],
  },
  {
    slug: "la-vega",
    name: "La Vega",
    province: "provincia La Vega, región del Cibao",
    centers: [{ lat: 19.2221, lng: -70.5296 }],
    radiusKm: 15,
    blurb:
      "La Vega, en el corazón del Cibao, atiende a pacientes de la ciudad y de zonas de montaña como Jarabacoa y Constanza.",
    areas: ["Jarabacoa", "Constanza", "Jima"],
  },
  {
    slug: "san-francisco-de-macoris",
    name: "San Francisco de Macorís",
    province: "provincia Duarte, región del Cibao",
    centers: [{ lat: 19.3008, lng: -70.2526 }],
    radiusKm: 15,
    blurb:
      "San Francisco de Macorís, capital de la provincia Duarte, es el principal centro de servicios del nordeste del Cibao.",
    areas: ["Pimentel", "Castillo", "Villa Riva"],
  },
  {
    slug: "bani",
    name: "Baní",
    province: "provincia Peravia, región Sur",
    centers: [{ lat: 18.2796, lng: -70.3319 }],
    radiusKm: 12,
    blurb:
      "Baní, capital de la provincia Peravia, ofrece consultas médicas a su población y a comunidades del sur como Paya y Matanzas.",
    areas: ["Paya", "Matanzas", "Nizao"],
  },
  {
    slug: "bonao",
    name: "Bonao",
    province: "provincia Monseñor Nouel, región del Cibao",
    centers: [{ lat: 18.942, lng: -70.4092 }],
    radiusKm: 12,
    blurb:
      "Bonao, capital de Monseñor Nouel, está en la autopista Duarte, a medio camino entre Santo Domingo y Santiago.",
    areas: ["Maimón", "Piedra Blanca"],
  },
  {
    slug: "barahona",
    name: "Barahona",
    province: "provincia Barahona, región Sur",
    centers: [{ lat: 18.2085, lng: -71.1008 }],
    radiusKm: 15,
    blurb:
      "Barahona es la principal ciudad del suroeste y referencia de salud para comunidades de la costa y la sierra de Bahoruco.",
    areas: ["Paraíso", "Enriquillo", "Cabral"],
  },
];

/** City by slug. */
export const CITY_BY_SLUG: Record<string, CitySeo> = Object.fromEntries(
  CITIES_SEO.map((c) => [c.slug, c])
);


/** Great-circle distance in km. */
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** True when a point (consultorio) is within the city's radius of any of its centers. */
export function pointInCity(city: CitySeo, p: { lat?: number | null; lng?: number | null }): boolean {
  if (p.lat == null || p.lng == null) return false;
  return city.centers.some((c) => distanceKm(c, { lat: p.lat!, lng: p.lng! }) <= city.radiusKm);
}

/** Radius in km for the API's `radiusKm` search param (no unit conversion). */
export function cityRadiusKm(city: CitySeo): number {
  return city.radiusKm;
}
