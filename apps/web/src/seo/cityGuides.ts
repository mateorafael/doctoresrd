/**
 * Local guides for the cities where DoctoresRD publishes a city hub (/medicos/{city}) and
 * indexes /especialidades/{specialty}/{city} even before a doctor is listed.
 *
 * Everything here is factual, first-hand local context (areas, straight-line distances in km,
 * how to prepare a first visit). Nothing is invented about doctors or clinics DoctoresRD does
 * not have: pages say plainly when no doctor is listed yet. Pure data module (shared with the
 * prerender), so imports are relative with a ".js" suffix.
 */
import { CITY_BY_SLUG, distanceKm } from "./cities.js";

/** FAQ item (same shape as content.ts Faq). */
type GuideFaq = { q: string; a: string };

/** A landmark reference (never presented as affiliated with DoctoresRD). */
export type KnownFacility = { name: string; type: string };

/** City guide. */
export type CityGuide = {
  citySlug: string;
  /** Short name used in copy and search phrases ("Santiago"). */
  short: string;
  /** Hub path. */
  hubPath: string;
  /** Date (YYYY-MM-DD) of the last real change to the guide copy; used as sitemap lastmod. */
  updated: string;
  /** Specialty slugs with an indexable city page even without listed doctors. */
  featured: string[];
  /** Neighborhoods and nearby municipalities. */
  neighborhoods: string[];
  /** Nearby places with coordinates, to print straight-line distances in km. */
  nearby: { name: string; lat: number; lng: number }[];
  /** Well-known health centers of the city (reference only). */
  facilities: KnownFacility[];
  hubTitle: string;
  hubDescription: string;
  hubLead: string[];
  hubFaqs: GuideFaq[];
};

/** Specialties people search most; each has a first-visit checklist below. */
export const FEATURED_SPECIALTIES = [
  "odontologia",
  "ginecologia-obstetricia",
  "pediatria",
  "cardiologia",
  "dermatologia",
  "medicina-general",
  "medicina-familiar",
  "medicina-interna",
  "oftalmologia",
  "traumatologia-ortopedia",
  "psicologia-clinica",
  "psiquiatria",
  "urologia",
  "neurologia",
  "gastroenterologia",
  "endocrinologia",
  "otorrinolaringologia",
  "nutricion",
] as const;

/** What to bring / ask at the first visit, per featured specialty. */
export const FIRST_VISIT_TIPS: Record<string, string[]> = {
  odontologia: [
    "Lleva radiografías o informes de tratamientos dentales anteriores, si los tienes.",
    "Avisa si tomas anticoagulantes u otros medicamentos y si eres alérgico a la anestesia o al látex.",
    "Pide el plan de tratamiento por escrito y confirma con tu ARS qué cubre antes de empezar procedimientos largos.",
  ],
  "ginecologia-obstetricia": [
    "Anota la fecha de tu última menstruación y la duración habitual de tu ciclo.",
    "Lleva tus últimos resultados (Papanicolaou, sonografías, análisis) y la lista de medicamentos o anticonceptivos que usas.",
    "Si estás embarazada, lleva tu carné prenatal y los estudios del embarazo.",
  ],
  pediatria: [
    "Lleva la tarjeta de vacunación y el peso y la talla de las últimas consultas.",
    "Anota desde cuándo hay síntomas, la temperatura y los medicamentos que ya le diste.",
    "Si es su primera cita, prepara las preguntas sobre alimentación, sueño y desarrollo.",
  ],
  cardiologia: [
    "Lleva electrocardiogramas, ecocardiogramas o análisis anteriores.",
    "Mide tu presión varios días antes y anota los valores y los síntomas (palpitaciones, falta de aire, dolor de pecho).",
    "Lleva la lista exacta de tus medicamentos, con dosis.",
  ],
  dermatologia: [
    "Toma fotos de la lesión o la erupción a lo largo de los días: ayudan a ver cómo evoluciona.",
    "No te apliques cremas nuevas justo antes de la cita, salvo indicación médica.",
    "Anota alergias, productos que usas en la piel y antecedentes de cáncer de piel en la familia.",
  ],
  "medicina-general": [
    "Escribe tus síntomas, desde cuándo los tienes y qué los mejora o empeora.",
    "Lleva la lista de medicamentos y suplementos que tomas y tus análisis recientes.",
    "Pregunta qué estudios necesitas y si debes darle seguimiento con un especialista.",
  ],
  "medicina-familiar": [
    "Lleva tu historial de vacunas, análisis y la lista de medicamentos de todos los que vayan a la consulta.",
    "Anota antecedentes importantes de la familia (diabetes, hipertensión, cáncer).",
    "Aprovecha para preguntar por chequeos preventivos según tu edad.",
  ],
  "medicina-interna": [
    "Reúne los resultados de análisis y estudios de imágenes de los últimos meses.",
    "Lleva la lista de tus enfermedades crónicas y de todos los medicamentos, con dosis y horarios.",
    "Anota los síntomas nuevos y cuándo aparecieron.",
  ],
  oftalmologia: [
    "Lleva tus lentes o lentes de contacto actuales y tu última receta.",
    "Si te van a dilatar las pupilas, ve acompañado y evita manejar después.",
    "Anota antecedentes de diabetes, hipertensión o enfermedades de los ojos en la familia.",
  ],
  "traumatologia-ortopedia": [
    "Lleva radiografías, resonancias o informes anteriores de la zona afectada.",
    "Anota cómo y cuándo ocurrió la lesión, qué movimientos duelen y qué analgésicos usaste.",
    "Usa ropa cómoda que permita examinar la articulación.",
  ],
  "psicologia-clinica": [
    "Piensa qué te gustaría trabajar y qué esperas de las sesiones; no necesitas tenerlo todo claro.",
    "Pregunta por la duración y la frecuencia de las sesiones y si hay modalidad en línea.",
    "Lleva informes previos si ya estuviste en terapia o con un psiquiatra.",
  ],
  psiquiatria: [
    "Lleva la lista de medicamentos actuales y anteriores, y cómo respondiste a cada uno.",
    "Anota síntomas, sueño, apetito y estado de ánimo de las últimas semanas.",
    "Si puedes, ve con un familiar que pueda aportar lo que observa.",
  ],
  urologia: [
    "Anota los síntomas urinarios, su frecuencia y desde cuándo los tienes.",
    "Lleva análisis de orina, sonografías o PSA anteriores, si los tienes.",
    "Pregunta con tranquilidad: el urólogo trata estos temas con total confidencialidad.",
  ],
  neurologia: [
    "Lleva un diario de síntomas (dolores de cabeza, mareos, convulsiones) con fechas y duración.",
    "Trae resonancias, tomografías o electroencefalogramas anteriores y la lista de medicamentos.",
    "Si hubo episodios, pide a quien los presenció que describa lo que vio.",
  ],
  gastroenterologia: [
    "Anota qué comidas empeoran o mejoran tus síntomas y cada cuánto ocurren.",
    "Lleva análisis, endoscopias o sonografías anteriores.",
    "Pregunta si necesitas ayuno o una preparación especial antes de algún estudio.",
  ],
  endocrinologia: [
    "Lleva tus últimos análisis (glucosa, hemoglobina glicosilada, tiroides) y tus mediciones de glucosa en casa.",
    "Anota cambios de peso, energía y apetito, y los medicamentos que usas.",
    "Pregunta por la frecuencia de controles y qué estudios debes repetir.",
  ],
  otorrinolaringologia: [
    "Anota si el problema afecta oído, nariz o garganta, desde cuándo y qué lo desencadena.",
    "Lleva audiometrías, tomografías de senos paranasales o informes anteriores.",
    "Evita limpiarte los oídos con hisopos antes de la cita.",
  ],
  nutricion: [
    "Anota lo que comes en un día típico y tus horarios de comida.",
    "Lleva tus análisis recientes y la lista de medicamentos y suplementos.",
    "Define tu objetivo (bajar de peso, controlar la diabetes, ganar masa muscular) para ajustar el plan.",
  ],
};

/** Straight-line distance, rounded to whole km. */
function km(from: { lat: number; lng: number }, to: { lat: number; lng: number }): number {
  return Math.max(1, Math.round(distanceKm(from, to)));
}

/** Distances (km, straight line) from the city center to its nearby places. */
export function nearbyDistances(g: CityGuide): { name: string; km: number }[] {
  const center = CITY_BY_SLUG[g.citySlug].centers[0];
  return g.nearby.map((p) => ({ name: p.name, km: km(center, p) })).sort((a, b) => a.km - b.km);
}

/** City guides keyed by city slug. */
export const CITY_GUIDES: Record<string, CityGuide> = {
  santiago: {
    citySlug: "santiago",
    short: "Santiago",
    hubPath: "/medicos/santiago",
    updated: "2026-12-14",
    featured: [...FEATURED_SPECIALTIES],
    neighborhoods: ["Los Jardines Metropolitanos", "Bella Vista", "Cerros de Gurabo", "Villa Olga", "Gurabo", "Cienfuegos"],
    nearby: [
      { name: "Tamboril", lat: 19.4833, lng: -70.6167 },
      { name: "Villa González", lat: 19.5167, lng: -70.8 },
      { name: "La Vega", lat: 19.2221, lng: -70.5296 },
      { name: "Puerto Plata", lat: 19.7934, lng: -70.6884 },
      { name: "Bonao", lat: 18.942, lng: -70.4092 },
      { name: "Santo Domingo", lat: 18.4861, lng: -69.9312 },
    ],
    facilities: [
      { name: "Hospital Regional Universitario José María Cabral y Báez", type: "hospital público" },
      { name: "Hospital Infantil Regional Universitario Dr. Arturo Grullón", type: "hospital público pediátrico" },
      { name: "Hospital Metropolitano de Santiago (HOMS)", type: "hospital privado" },
      { name: "Clínica Unión Médica del Norte", type: "clínica privada" },
    ],
    hubTitle: "Médicos en Santiago de los Caballeros | Cita en línea | DoctoresRD",
    hubDescription:
      "Médicos y especialistas en Santiago de los Caballeros: dentista, pediatra, ginecólogo, cardiólogo y más. Reserva tu cita en línea en DoctoresRD.",
    hubLead: [
      "Santiago de los Caballeros es la segunda ciudad del país y el centro de salud del Cibao: pacientes de Tamboril, Villa González, Moca, La Vega, Puerto Plata y otras comunidades del norte viajan aquí para consultar a un especialista.",
      "DoctoresRD reúne en esta página las especialidades más buscadas en Santiago, con lo que trata cada una, cómo prepararte para la primera consulta y los médicos con consultorio en la ciudad que ya publicaron su perfil verificado.",
    ],
    hubFaqs: [
      {
        q: "¿Cómo encuentro un médico en Santiago de los Caballeros?",
        a: "Elige la especialidad en esta página (por ejemplo dentista, pediatra o ginecólogo en Santiago) y revisa los perfiles con consultorio en la ciudad. En cada perfil verás sus consultorios, horarios disponibles y puedes reservar la cita en línea. También puedes usar el buscador de DoctoresRD con tu ubicación para ordenar los resultados por distancia en kilómetros.",
      },
      {
        q: "¿Ya hay médicos de DoctoresRD en Santiago?",
        a: "DoctoresRD está abriendo su red en Santiago. Solo aparecen médicos con el exequátur verificado y un consultorio en la ciudad; la lista de esta página se actualiza sola cuando un médico publica su perfil. Si todavía no ves a nadie en tu especialidad, vuelve pronto o consulta las especialidades disponibles en todo el país.",
      },
      {
        q: "Soy médico con consultorio en Santiago: ¿cómo aparezco aquí?",
        a: "Crea tu perfil en DoctoresRD, agrega tu exequátur y tu consultorio en Santiago con su ubicación y tus horarios. Cuando tu exequátur esté verificado, tu perfil se publica y aparece en la página de tu especialidad en Santiago y en los resultados del buscador cercanos a ti.",
      },
      {
        q: "¿Qué zonas de Santiago cubren los resultados?",
        a: "Los médicos que aparecen son los que tienen un consultorio a menos de 18 km del centro de Santiago, lo que incluye sectores como Los Jardines Metropolitanos, Bella Vista, Cerros de Gurabo y Villa Olga, y municipios cercanos como Tamboril y Villa González.",
      },
      {
        q: "¿Qué hago ante una emergencia en Santiago?",
        a: "Llama al 9-1-1. DoctoresRD sirve para agendar consultas, no para emergencias. Las clínicas y hospitales con servicio de emergencia registrados en DoctoresRD aparecen en la sección de clínicas y hospitales de Santiago.",
      },
    ],
  },
  "santo-domingo": {
    citySlug: "santo-domingo",
    short: "Santo Domingo",
    hubPath: "/medicos/santo-domingo",
    updated: "2026-12-14",
    featured: [...FEATURED_SPECIALTIES],
    neighborhoods: ["Piantini", "Naco", "Gazcue", "Bella Vista", "Los Prados", "Ensanche Ozama"],
    nearby: [
      { name: "San Cristóbal", lat: 18.4167, lng: -70.1 },
      { name: "Boca Chica", lat: 18.4497, lng: -69.6053 },
      { name: "San Pedro de Macorís", lat: 18.4539, lng: -69.3086 },
      { name: "Baní", lat: 18.2796, lng: -70.3319 },
      { name: "Santiago de los Caballeros", lat: 19.4517, lng: -70.697 },
    ],
    facilities: [],
    hubTitle: "Médicos en Santo Domingo | Cita en línea | DoctoresRD",
    hubDescription:
      "Médicos y especialistas en Santo Domingo: dentista, pediatra, ginecólogo, cardiólogo y más. Reserva tu cita en línea en DoctoresRD.",
    hubLead: [
      "Santo Domingo, la capital, concentra la mayor oferta de consultorios del país: del Distrito Nacional a Santo Domingo Este, Norte y Oeste.",
      "Aquí tienes las especialidades más buscadas en Santo Domingo, con lo que trata cada una, cómo prepararte para la primera consulta y los médicos con consultorio en la ciudad que ya publicaron su perfil verificado en DoctoresRD.",
    ],
    hubFaqs: [
      {
        q: "¿Cómo encuentro un médico en Santo Domingo?",
        a: "Elige la especialidad en esta página y revisa los perfiles con consultorio en Santo Domingo. En cada perfil verás consultorios y horarios disponibles, y puedes reservar en línea. El buscador de DoctoresRD también ordena los resultados por distancia en kilómetros desde tu ubicación.",
      },
      {
        q: "¿Qué zonas de Santo Domingo cubren los resultados?",
        a: "Aparecen los médicos con un consultorio a menos de 25 km del centro de la capital: Distrito Nacional, Santo Domingo Este, Norte y Oeste.",
      },
      {
        q: "¿Qué hago ante una emergencia?",
        a: "Llama al 9-1-1. DoctoresRD sirve para agendar consultas, no para emergencias.",
      },
    ],
  },
};

/** Guide of a city, if it has one. */
export function cityGuide(citySlug: string | undefined): CityGuide | undefined {
  return citySlug ? CITY_GUIDES[citySlug] : undefined;
}

/** City specialty page that is indexable even without listed doctors. */
export function isFeaturedCitySpecialty(citySlug: string | undefined, specSlug: string): boolean {
  return Boolean(cityGuide(citySlug)?.featured.includes(specSlug));
}
