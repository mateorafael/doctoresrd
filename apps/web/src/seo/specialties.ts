/**
 * SEO content for every specialty of the catalog (packages/shared specialtiesCatalog).
 * Each entry powers /especialidades/{slug} (and the city variants): Spanish H1, intro,
 * what the specialty treats, when to see one, common search terms and FAQ.
 *
 * Copy is educational and non-diagnostic; it never replaces a medical evaluation.
 * Pure data module (shared with the prerender and Vercel functions).
 */
export type SchemaSpecialty =
  | "Anesthesia"
  | "Cardiovascular"
  | "Dentistry"
  | "Dermatology"
  | "DietNutrition"
  | "Emergency"
  | "Endocrine"
  | "Gastroenterologic"
  | "Geriatric"
  | "Gynecologic"
  | "Hematologic"
  | "Infectious"
  | "Musculoskeletal"
  | "Neurologic"
  | "Obstetric"
  | "Oncologic"
  | "Otolaryngologic"
  | "Pathology"
  | "Pediatric"
  | "Physiotherapy"
  | "PlasticSurgery"
  | "PrimaryCare"
  | "Psychiatric"
  | "Pulmonary"
  | "Radiography"
  | "Renal"
  | "Rheumatologic"
  | "Surgical"
  | "Urologic";

export type SpecialtySeo = {
  /** Catalog id (spec-…), same as the API's specialtyId. */
  id: string;
  slug: string;
  /** Specialty name, e.g. "Neurología". */
  name: string;
  /** Plural professional title used in H1/titles, e.g. "Neurólogos". */
  plural: string;
  /** Singular masculine / feminine, lowercase, e.g. "neurólogo" / "neuróloga". */
  m: string;
  f: string;
  /** One-paragraph description of the specialty. */
  summary: string;
  /** Conditions / services the specialty commonly handles. */
  treats: string[];
  /** Signs that it may be a good moment to book a consultation. */
  whenToSee: string[];
  /** Other ways people search for this specialist (used naturally in the copy). */
  aka: string[];
  /** schema.org MedicalSpecialty enumeration member, when one fits. */
  schema?: SchemaSpecialty;
};

export const SPECIALTIES_SEO: SpecialtySeo[] = [
  {
    id: "spec-general",
    slug: "medicina-general",
    name: "Medicina general",
    plural: "Médicos generales",
    m: "médico general",
    f: "médica general",
    summary:
      "El médico general es el primer punto de contacto con el sistema de salud: evalúa síntomas comunes, da seguimiento a enfermedades crónicas sencillas, indica análisis básicos y te refiere al especialista adecuado cuando hace falta.",
    treats: [
      "Fiebre, gripe, catarro y otras infecciones comunes",
      "Chequeos médicos anuales y certificados de salud",
      "Control de presión arterial, azúcar y colesterol",
      "Dolores de cabeza, estómago o espalda leves",
      "Revisión de resultados de laboratorio",
      "Orientación sobre vacunas y prevención",
    ],
    whenToSee: [
      "Tienes un síntoma nuevo y no sabes a qué especialista acudir",
      "Necesitas un chequeo de rutina o un certificado médico",
      "Quieres revisar tus análisis de sangre u orina",
      "Necesitas una referencia para un especialista o para tu ARS",
    ],
    aka: ["médico general cerca de mí", "doctor de cabecera", "médico de consulta general", "chequeo médico"],
    schema: "PrimaryCare",
  },
  {
    id: "spec-family",
    slug: "medicina-familiar",
    name: "Medicina familiar",
    plural: "Médicos de familia",
    m: "médico de familia",
    f: "médica de familia",
    summary:
      "La medicina familiar atiende a personas de todas las edades dentro de su contexto familiar y comunitario. El médico familiar da seguimiento continuo, previene enfermedades y coordina la atención con otros especialistas.",
    treats: [
      "Atención integral de niños, adultos y personas mayores",
      "Control de hipertensión, diabetes y colesterol",
      "Salud preventiva, vacunación y chequeos periódicos",
      "Problemas comunes de salud mental como estrés o insomnio",
      "Planificación familiar y salud sexual",
      "Seguimiento de varios problemas de salud a la vez",
    ],
    whenToSee: [
      "Buscas un médico de cabecera para toda la familia",
      "Tienes varias condiciones crónicas y quieres un seguimiento coordinado",
      "Necesitas un chequeo preventivo según tu edad",
      "Quieres orientación antes de ir a un especialista",
    ],
    aka: ["médico familiar", "médico de cabecera", "doctor de la familia", "médico familiar cerca de mí"],
    schema: "PrimaryCare",
  },
  {
    id: "spec-internal",
    slug: "medicina-interna",
    name: "Medicina interna",
    plural: "Internistas",
    m: "internista",
    f: "internista",
    summary:
      "El internista es el especialista en las enfermedades del adulto. Se ocupa del diagnóstico y manejo de enfermedades crónicas y de casos con varios órganos involucrados, sin cirugía.",
    treats: [
      "Hipertensión arterial y riesgo cardiovascular",
      "Diabetes y alteraciones del colesterol",
      "Enfermedades crónicas en adultos y adultos mayores",
      "Síntomas generales como cansancio, pérdida de peso o fiebre persistente",
      "Evaluación preoperatoria",
      "Pacientes con varias enfermedades y muchos medicamentos",
    ],
    whenToSee: [
      "Tienes una enfermedad crónica que necesita control regular",
      "Tus síntomas no encajan claramente en una sola especialidad",
      "Te van a operar y necesitas una evaluación previa",
      "Tomas varios medicamentos y quieres revisarlos",
    ],
    aka: ["médico internista", "especialista en medicina interna", "internista cerca de mí"],
    schema: "PrimaryCare",
  },
  {
    id: "spec-pediatrics",
    slug: "pediatria",
    name: "Pediatría",
    plural: "Pediatras",
    m: "pediatra",
    f: "pediatra",
    summary:
      "El pediatra es el médico de niños: cuida la salud de bebés, niños y adolescentes, vigila su crecimiento y desarrollo, aplica el esquema de vacunación y trata las enfermedades propias de la infancia.",
    treats: [
      "Controles del niño sano y del recién nacido",
      "Vacunación según el esquema nacional",
      "Fiebre, diarrea, infecciones respiratorias y de oído",
      "Crecimiento, alimentación y desarrollo",
      "Alergias, asma y problemas de la piel en niños",
      "Orientación a padres en cada etapa",
    ],
    whenToSee: [
      "Tienes un recién nacido o toca el control de tu hijo",
      "Tu niño tiene fiebre, tos o diarrea que no mejora",
      "Te preocupa su peso, talla o desarrollo",
      "Necesitas ponerle las vacunas al día",
    ],
    aka: ["médico de niños", "doctor de niños", "pediatra cerca de mí", "pediatra para bebés"],
    schema: "Pediatric",
  },
  {
    id: "spec-cardiology",
    slug: "cardiologia",
    name: "Cardiología",
    plural: "Cardiólogos",
    m: "cardiólogo",
    f: "cardióloga",
    summary:
      "El cardiólogo diagnostica y trata las enfermedades del corazón y de los vasos sanguíneos. Usa estudios como el electrocardiograma, el ecocardiograma o la prueba de esfuerzo para evaluar tu salud cardiovascular.",
    treats: [
      "Hipertensión arterial de difícil control",
      "Dolor de pecho, palpitaciones y arritmias",
      "Insuficiencia cardíaca y enfermedad coronaria",
      "Soplos y enfermedades de las válvulas",
      "Evaluación cardiovascular antes de cirugías o deportes",
      "Prevención en personas con diabetes, colesterol alto o antecedentes familiares",
    ],
    whenToSee: [
      "Sientes palpitaciones, falta de aire o cansancio al hacer esfuerzos",
      "Tu presión arterial se mantiene alta pese al tratamiento",
      "Tienes antecedentes familiares de infarto o muerte súbita",
      "Te pidieron un electrocardiograma o una evaluación prequirúrgica",
    ],
    aka: ["médico del corazón", "especialista del corazón", "cardiólogo cerca de mí"],
    schema: "Cardiovascular",
  },
  {
    id: "spec-dermatology",
    slug: "dermatologia",
    name: "Dermatología",
    plural: "Dermatólogos",
    m: "dermatólogo",
    f: "dermatóloga",
    summary:
      "El dermatólogo se ocupa de la piel, el cabello y las uñas. Trata desde el acné y las manchas hasta infecciones de la piel, y revisa lunares para detectar a tiempo el cáncer de piel, algo importante en un clima tropical con mucho sol.",
    treats: [
      "Acné, rosácea y manchas en la piel",
      "Dermatitis, eczema y psoriasis",
      "Hongos e infecciones de la piel y las uñas",
      "Caída del cabello",
      "Revisión de lunares y prevención del cáncer de piel",
      "Procedimientos de dermatología estética",
    ],
    whenToSee: [
      "Un lunar cambió de tamaño, forma o color",
      "Tienes acné o picazón que no mejora con cuidados básicos",
      "Notas caída de cabello o cambios en las uñas",
      "Quieres un chequeo de piel por exposición al sol",
    ],
    aka: ["médico de la piel", "doctor de la piel", "dermatólogo cerca de mí"],
    schema: "Dermatology",
  },
  {
    id: "spec-obgyn",
    slug: "ginecologia-obstetricia",
    name: "Ginecología y obstetricia",
    plural: "Ginecólogos y obstetras",
    m: "ginecólogo",
    f: "ginecóloga",
    summary:
      "El ginecólogo-obstetra cuida la salud reproductiva de la mujer en todas sus etapas: chequeos ginecológicos, planificación familiar, control del embarazo y parto, y la menopausia.",
    treats: [
      "Chequeo ginecológico y Papanicolaou",
      "Control prenatal, embarazo y parto",
      "Planificación familiar y métodos anticonceptivos",
      "Alteraciones de la menstruación y dolor pélvico",
      "Infecciones vaginales",
      "Menopausia y salud de la mujer madura",
    ],
    whenToSee: [
      "Toca tu chequeo ginecológico o Papanicolaou anual",
      "Estás embarazada o planeas estarlo",
      "Tienes menstruaciones irregulares, abundantes o muy dolorosas",
      "Quieres elegir un método anticonceptivo",
    ],
    aka: ["ginecóloga cerca de mí", "obstetra", "ginecobstetra", "médico de la mujer"],
    schema: "Gynecologic",
  },
  {
    id: "spec-neurology",
    slug: "neurologia",
    name: "Neurología",
    plural: "Neurólogos",
    m: "neurólogo",
    f: "neuróloga",
    summary:
      "El neurólogo diagnostica y trata, sin cirugía, las enfermedades del sistema nervioso: el cerebro, la médula espinal y los nervios. Atiende problemas como migrañas, epilepsia, mareos, temblores o pérdida de memoria.",
    treats: [
      "Dolores de cabeza frecuentes y migraña",
      "Epilepsia y convulsiones",
      "Secuelas y prevención de accidentes cerebrovasculares (ACV)",
      "Temblores y enfermedad de Parkinson",
      "Pérdida de memoria y demencias",
      "Hormigueos, adormecimiento y neuropatías",
    ],
    whenToSee: [
      "Tienes dolores de cabeza intensos o cada vez más frecuentes",
      "Sientes hormigueo, debilidad o adormecimiento en brazos o piernas",
      "Notas temblores, mareos frecuentes o problemas de equilibrio",
      "Tú o un familiar presentan olvidos que afectan la vida diaria",
    ],
    aka: ["neurólogo cerca de mí", "médico de los nervios", "especialista en el cerebro", "neuróloga"],
    schema: "Neurologic",
  },
  {
    id: "spec-psychiatry",
    slug: "psiquiatria",
    name: "Psiquiatría",
    plural: "Psiquiatras",
    m: "psiquiatra",
    f: "psiquiatra",
    summary:
      "El psiquiatra es el médico especialista en salud mental. Evalúa y trata trastornos del ánimo, la ansiedad, el sueño y la conducta, y puede indicar medicamentos además de psicoterapia.",
    treats: [
      "Depresión y trastorno bipolar",
      "Ansiedad, ataques de pánico y fobias",
      "Insomnio y otros problemas del sueño",
      "Trastorno por déficit de atención (TDAH)",
      "Adicciones al alcohol y otras sustancias",
      "Esquizofrenia y otros trastornos psicóticos",
    ],
    whenToSee: [
      "La tristeza, la ansiedad o el insomnio duran semanas y afectan tu vida",
      "Necesitas evaluar o ajustar un tratamiento con medicamentos",
      "Tienes cambios bruscos de ánimo o de conducta",
      "Quieres ayuda para dejar el alcohol u otras sustancias",
    ],
    aka: ["psiquiatra cerca de mí", "médico de salud mental", "especialista en ansiedad y depresión"],
    schema: "Psychiatric",
  },
  {
    id: "spec-psychology",
    slug: "psicologia-clinica",
    name: "Psicología clínica",
    plural: "Psicólogos clínicos",
    m: "psicólogo",
    f: "psicóloga",
    summary:
      "El psicólogo clínico evalúa y acompaña problemas emocionales y de conducta mediante psicoterapia. Trabaja con niños, adolescentes, adultos, parejas y familias.",
    treats: [
      "Ansiedad, estrés y depresión",
      "Duelo y situaciones de crisis",
      "Problemas de pareja y de familia",
      "Dificultades de aprendizaje y conducta en niños",
      "Autoestima y habilidades sociales",
      "Terapia cognitivo-conductual",
    ],
    whenToSee: [
      "Te sientes abrumado, triste o ansioso con frecuencia",
      "Atraviesas una pérdida, una separación o un cambio difícil",
      "Tu hijo tiene problemas de conducta o en la escuela",
      "Quieres mejorar la comunicación en tu pareja o familia",
    ],
    aka: ["psicólogo cerca de mí", "psicóloga", "terapeuta", "terapia psicológica"],
  },
  {
    id: "spec-ophthalmology",
    slug: "oftalmologia",
    name: "Oftalmología",
    plural: "Oftalmólogos",
    m: "oftalmólogo",
    f: "oftalmóloga",
    summary:
      "El oftalmólogo es el médico de los ojos. Evalúa la visión, trata enfermedades oculares y realiza cirugías como la de cataratas o la corrección de la vista.",
    treats: [
      "Miopía, hipermetropía, astigmatismo y presbicia",
      "Cataratas",
      "Glaucoma",
      "Ojo rojo, conjuntivitis y ojo seco",
      "Retinopatía diabética y enfermedades de la retina",
      "Control de la visión en niños",
    ],
    whenToSee: [
      "Ves borroso de cerca o de lejos",
      "Tienes diabetes o hipertensión y necesitas revisar la retina",
      "Tienes antecedentes familiares de glaucoma",
      "Presentas dolor, enrojecimiento o pérdida súbita de visión",
    ],
    aka: ["médico de los ojos", "oculista", "oftalmólogo cerca de mí", "doctor de la vista"],
  },
  {
    id: "spec-ent",
    slug: "otorrinolaringologia",
    name: "Otorrinolaringología",
    plural: "Otorrinolaringólogos",
    m: "otorrino",
    f: "otorrina",
    summary:
      "El otorrinolaringólogo (otorrino) trata las enfermedades del oído, la nariz, la garganta y las estructuras de la cabeza y el cuello, tanto en niños como en adultos.",
    treats: [
      "Sinusitis y rinitis",
      "Otitis, dolor de oído y pérdida de audición",
      "Amigdalitis y adenoides",
      "Ronquidos y apnea del sueño",
      "Mareo y vértigo de origen en el oído",
      "Ronquera y problemas de la voz",
    ],
    whenToSee: [
      "Tienes sinusitis o dolor de garganta que se repiten",
      "Oyes menos o tienes zumbido en los oídos",
      "Roncas fuerte o haces pausas al respirar dormido",
      "Tienes ronquera por más de dos semanas",
    ],
    aka: ["otorrino", "otorrino cerca de mí", "médico de oído, nariz y garganta", "ORL"],
    schema: "Otolaryngologic",
  },
  {
    id: "spec-ortho",
    slug: "traumatologia-ortopedia",
    name: "Traumatología y ortopedia",
    plural: "Traumatólogos y ortopedistas",
    m: "traumatólogo",
    f: "traumatóloga",
    summary:
      "El traumatólogo-ortopeda trata los problemas de huesos, articulaciones, músculos, tendones y ligamentos, ya sean por lesiones, desgaste o deformidades, con tratamiento médico o quirúrgico.",
    treats: [
      "Fracturas, esguinces y luxaciones",
      "Dolor de rodilla, hombro, cadera o columna",
      "Artrosis y reemplazo de articulaciones",
      "Lesiones deportivas de meniscos y ligamentos",
      "Hernias de disco y dolor lumbar",
      "Problemas de pies y manos",
    ],
    whenToSee: [
      "Sufriste una caída, un golpe o una lesión deportiva",
      "Tienes dolor articular que limita tus actividades",
      "Una articulación se inflama, cruje o se bloquea",
      "El dolor de espalda baja no mejora en varias semanas",
    ],
    aka: ["traumatólogo cerca de mí", "ortopeda", "ortopedista", "médico de los huesos"],
    schema: "Musculoskeletal",
  },
  {
    id: "spec-urology",
    slug: "urologia",
    name: "Urología",
    plural: "Urólogos",
    m: "urólogo",
    f: "uróloga",
    summary:
      "El urólogo trata las enfermedades del tracto urinario en hombres y mujeres (riñones, vejiga, uretra) y del aparato reproductor masculino, incluida la próstata.",
    treats: [
      "Piedras en los riñones (cálculos)",
      "Infecciones urinarias repetidas",
      "Crecimiento de la próstata y chequeo prostático",
      "Incontinencia urinaria",
      "Disfunción eréctil e infertilidad masculina",
      "Vasectomía",
    ],
    whenToSee: [
      "Tienes dolor al orinar, sangre en la orina o infecciones frecuentes",
      "Te levantas muchas veces de noche a orinar",
      "Eres hombre mayor de 45–50 años y quieres tu chequeo de próstata",
      "Tienes dolor intenso en la espalda baja o el costado que baja a la ingle",
    ],
    aka: ["urólogo cerca de mí", "médico de la próstata", "especialista en vías urinarias"],
    schema: "Urologic",
  },
  {
    id: "spec-nephrology",
    slug: "nefrologia",
    name: "Nefrología",
    plural: "Nefrólogos",
    m: "nefrólogo",
    f: "nefróloga",
    summary:
      "El nefrólogo es el especialista en los riñones. Detecta y trata la enfermedad renal, controla la presión arterial relacionada con el riñón y maneja la diálisis y el trasplante renal.",
    treats: [
      "Enfermedad renal crónica",
      "Daño renal por diabetes o hipertensión",
      "Proteínas o sangre en la orina",
      "Alteraciones de sodio, potasio y otros electrolitos",
      "Hemodiálisis y diálisis peritoneal",
      "Seguimiento de trasplante renal",
    ],
    whenToSee: [
      "Tus análisis muestran creatinina elevada o proteínas en la orina",
      "Tienes diabetes o hipertensión de muchos años",
      "Notas hinchazón de piernas o cara sin causa clara",
      "Tienes antecedentes familiares de enfermedad renal",
    ],
    aka: ["médico de los riñones", "nefrólogo cerca de mí", "especialista en riñones"],
    schema: "Renal",
  },
  {
    id: "spec-endocrinology",
    slug: "endocrinologia",
    name: "Endocrinología",
    plural: "Endocrinólogos",
    m: "endocrinólogo",
    f: "endocrinóloga",
    summary:
      "El endocrinólogo trata las enfermedades de las glándulas y las hormonas, como la diabetes, la tiroides, la obesidad y los trastornos hormonales.",
    treats: [
      "Diabetes tipo 1 y tipo 2",
      "Hipotiroidismo, hipertiroidismo y nódulos de tiroides",
      "Obesidad y síndrome metabólico",
      "Síndrome de ovario poliquístico",
      "Osteoporosis",
      "Trastornos de la hipófisis y las glándulas suprarrenales",
    ],
    whenToSee: [
      "Tienes diabetes difícil de controlar",
      "Te encontraron un nódulo o alteraciones en la tiroides",
      "Hay cambios de peso, cansancio o caída de cabello sin explicación",
      "Tienes reglas irregulares o exceso de vello",
    ],
    aka: ["endocrino", "médico de la tiroides", "especialista en diabetes", "endocrinólogo cerca de mí"],
    schema: "Endocrine",
  },
  {
    id: "spec-gastro",
    slug: "gastroenterologia",
    name: "Gastroenterología",
    plural: "Gastroenterólogos",
    m: "gastroenterólogo",
    f: "gastroenteróloga",
    summary:
      "El gastroenterólogo trata las enfermedades del aparato digestivo: esófago, estómago, intestinos, hígado, vesícula y páncreas. Realiza estudios como la endoscopía y la colonoscopía.",
    treats: [
      "Acidez, reflujo y gastritis",
      "Helicobacter pylori y úlceras",
      "Colon irritable, estreñimiento y diarrea crónica",
      "Hígado graso y hepatitis",
      "Endoscopía y colonoscopía",
      "Detección temprana del cáncer de colon",
    ],
    whenToSee: [
      "Tienes acidez o dolor de estómago frecuente",
      "Cambió tu ritmo intestinal o ves sangre en las heces",
      "Bajas de peso sin explicación o tienes dificultad para tragar",
      "Tienes 45 años o más y no te has hecho una colonoscopía",
    ],
    aka: ["gastro", "gastroenterólogo cerca de mí", "médico del estómago", "especialista digestivo"],
    schema: "Gastroenterologic",
  },
  {
    id: "spec-pulmonology",
    slug: "neumologia",
    name: "Neumología",
    plural: "Neumólogos",
    m: "neumólogo",
    f: "neumóloga",
    summary:
      "El neumólogo trata las enfermedades de los pulmones y las vías respiratorias, como el asma, la EPOC, las infecciones respiratorias y los trastornos respiratorios del sueño.",
    treats: [
      "Asma y bronquitis crónica",
      "EPOC y enfisema",
      "Neumonía y tos persistente",
      "Apnea del sueño",
      "Pruebas de función pulmonar (espirometría)",
      "Secuelas respiratorias de infecciones",
    ],
    whenToSee: [
      "Tienes tos que dura más de tres semanas",
      "Te falta el aire o sientes silbidos en el pecho",
      "Fumas o fumaste y quieres revisar tus pulmones",
      "Roncas y te despiertas cansado",
    ],
    aka: ["neumólogo cerca de mí", "médico de los pulmones", "neumonólogo", "especialista en asma"],
    schema: "Pulmonary",
  },
  {
    id: "spec-rheumatology",
    slug: "reumatologia",
    name: "Reumatología",
    plural: "Reumatólogos",
    m: "reumatólogo",
    f: "reumatóloga",
    summary:
      "El reumatólogo diagnostica y trata enfermedades de las articulaciones, los músculos y del sistema inmune que afectan al aparato locomotor, como la artritis reumatoide o el lupus.",
    treats: [
      "Artritis reumatoide",
      "Lupus y otras enfermedades autoinmunes",
      "Gota y ácido úrico elevado",
      "Artrosis",
      "Fibromialgia",
      "Osteoporosis",
    ],
    whenToSee: [
      "Tienes dolor e inflamación en varias articulaciones",
      "Sientes rigidez por la mañana que dura más de media hora",
      "Te salió positivo un análisis de factor reumatoide o anticuerpos",
      "Tienes crisis repetidas de dolor intenso en el dedo gordo del pie",
    ],
    aka: ["reumatólogo cerca de mí", "médico de las articulaciones", "especialista en artritis"],
    schema: "Rheumatologic",
  },
  {
    id: "spec-oncology",
    slug: "oncologia",
    name: "Oncología",
    plural: "Oncólogos",
    m: "oncólogo",
    f: "oncóloga",
    summary:
      "El oncólogo diagnostica y trata el cáncer y acompaña al paciente durante todo el proceso: quimioterapia, inmunoterapia, radioterapia y seguimiento, en coordinación con cirujanos y otros especialistas.",
    treats: [
      "Cáncer de mama, próstata, colon, pulmón y otros",
      "Quimioterapia e inmunoterapia",
      "Radioterapia",
      "Seguimiento después del tratamiento",
      "Manejo de síntomas y cuidados paliativos",
      "Orientación sobre riesgo hereditario",
    ],
    whenToSee: [
      "Tienes un diagnóstico o sospecha de cáncer",
      "Te encontraron un tumor o una biopsia alterada",
      "Necesitas una segunda opinión sobre tu tratamiento",
      "Tienes antecedentes familiares importantes de cáncer",
    ],
    aka: ["oncólogo cerca de mí", "médico del cáncer", "especialista en cáncer"],
    schema: "Oncologic",
  },
  {
    id: "spec-hematology",
    slug: "hematologia",
    name: "Hematología",
    plural: "Hematólogos",
    m: "hematólogo",
    f: "hematóloga",
    summary:
      "El hematólogo trata las enfermedades de la sangre y de los órganos que la producen: anemias, problemas de coagulación y cánceres de la sangre como leucemias y linfomas.",
    treats: [
      "Anemias, incluida la anemia falciforme",
      "Trastornos de la coagulación y sangrados",
      "Trombosis",
      "Plaquetas o glóbulos blancos alterados",
      "Leucemias, linfomas y mieloma",
      "Trasplante de médula ósea",
    ],
    whenToSee: [
      "Tu hemograma muestra valores alterados",
      "Tienes moretones o sangrados sin causa aparente",
      "Tienes anemia que no mejora con tratamiento",
      "Tienes antecedentes de trombosis o de anemia falciforme en la familia",
    ],
    aka: ["hematólogo cerca de mí", "médico de la sangre", "especialista en anemia"],
    schema: "Hematologic",
  },
  {
    id: "spec-allergy",
    slug: "alergologia",
    name: "Alergología",
    plural: "Alergólogos",
    m: "alergólogo",
    f: "alergóloga",
    summary:
      "El alergólogo identifica qué te causa alergia y cómo tratarla. Realiza pruebas de alergia y trata el asma alérgica, la rinitis, las alergias a alimentos y a medicamentos.",
    treats: [
      "Rinitis alérgica y estornudos frecuentes",
      "Asma alérgica",
      "Alergias a alimentos",
      "Alergias a medicamentos y a picaduras",
      "Urticaria y dermatitis alérgica",
      "Pruebas de alergia e inmunoterapia (vacunas de alergia)",
    ],
    whenToSee: [
      "Tienes congestión, estornudos o picor de ojos casi todo el año",
      "Tuviste una reacción después de comer algo o tomar un medicamento",
      "Tienes ronchas en la piel que van y vienen",
      "Tu asma empeora con el polvo, la humedad o las mascotas",
    ],
    aka: ["alergista", "alergólogo cerca de mí", "médico de alergias", "inmunólogo"],
  },
  {
    id: "spec-infectious",
    slug: "infectologia",
    name: "Infectología",
    plural: "Infectólogos",
    m: "infectólogo",
    f: "infectóloga",
    summary:
      "El infectólogo trata infecciones complejas o persistentes causadas por virus, bacterias, hongos y parásitos, incluidas enfermedades tropicales y el VIH.",
    treats: [
      "Dengue, chikungunya y otras enfermedades tropicales",
      "VIH y hepatitis virales",
      "Infecciones que no responden a tratamiento",
      "Fiebre prolongada sin causa clara",
      "Infecciones de transmisión sexual",
      "Consejos y vacunas para viajeros",
    ],
    whenToSee: [
      "Tienes fiebre que dura más de una semana sin diagnóstico",
      "Una infección se repite o no mejora con antibióticos",
      "Necesitas control o tratamiento por VIH o hepatitis",
      "Vas a viajar y quieres orientación sobre vacunas",
    ],
    aka: ["infectólogo cerca de mí", "médico de enfermedades infecciosas", "especialista en infecciones"],
    schema: "Infectious",
  },
  {
    id: "spec-geriatrics",
    slug: "geriatria",
    name: "Geriatría",
    plural: "Geriatras",
    m: "geriatra",
    f: "geriatra",
    summary:
      "El geriatra se especializa en la salud de las personas mayores. Atiende de forma integral la memoria, la movilidad, las caídas y el uso de muchos medicamentos para mantener la independencia y la calidad de vida.",
    treats: [
      "Pérdida de memoria y demencia",
      "Caídas, debilidad y fragilidad",
      "Revisión de múltiples medicamentos",
      "Incontinencia",
      "Depresión en adultos mayores",
      "Cuidados paliativos y apoyo a cuidadores",
    ],
    whenToSee: [
      "Tu familiar mayor se ha caído o camina con inseguridad",
      "Notas olvidos o confusión nuevos",
      "Toma muchos medicamentos y quieres revisarlos",
      "Ha perdido peso, apetito o independencia",
    ],
    aka: ["médico de adultos mayores", "geriatra cerca de mí", "médico de ancianos"],
    schema: "Geriatric",
  },
  {
    id: "spec-rehab",
    slug: "medicina-fisica-rehabilitacion",
    name: "Medicina física y rehabilitación",
    plural: "Fisiatras",
    m: "fisiatra",
    f: "fisiatra",
    summary:
      "El fisiatra es el médico especialista en rehabilitación. Diagnostica y trata el dolor y las limitaciones de movimiento con terapia física, ejercicios, procedimientos y ayudas técnicas, para recuperar la función.",
    treats: [
      "Rehabilitación después de fracturas y cirugías",
      "Dolor de espalda y cuello",
      "Rehabilitación tras un ACV",
      "Lesiones deportivas",
      "Parálisis y problemas de movilidad en niños",
      "Planes de terapia física",
    ],
    whenToSee: [
      "Te operaron o tuviste una fractura y necesitas recuperar movilidad",
      "Tienes dolor muscular o articular persistente",
      "Un familiar tuvo un ACV y necesita rehabilitación",
      "Necesitas una indicación médica para terapia física",
    ],
    aka: ["fisiatra cerca de mí", "médico rehabilitador", "rehabilitación física", "terapia física"],
    schema: "Physiotherapy",
  },
  {
    id: "spec-sports",
    slug: "medicina-del-deporte",
    name: "Medicina del deporte",
    plural: "Médicos del deporte",
    m: "médico del deporte",
    f: "médica del deporte",
    summary:
      "El médico del deporte evalúa a personas físicamente activas y atletas: previene y trata lesiones, indica ejercicio seguro y prepara chequeos de aptitud deportiva.",
    treats: [
      "Chequeos de aptitud para el deporte",
      "Esguinces, tendinitis y lesiones musculares",
      "Conmociones en el deporte",
      "Planificación de ejercicio para personas con enfermedades crónicas",
      "Rendimiento y recuperación",
      "Prevención de lesiones",
    ],
    whenToSee: [
      "Vas a empezar a entrenar o competir y quieres un chequeo",
      "Tienes una lesión deportiva que no mejora",
      "Recibiste un golpe en la cabeza practicando deporte",
      "Quieres hacer ejercicio de forma segura con una condición de salud",
    ],
    aka: ["médico deportivo", "medicina deportiva", "médico del deporte cerca de mí"],
  },
  {
    id: "spec-emergency",
    slug: "medicina-de-emergencia",
    name: "Medicina de emergencia",
    plural: "Emergenciólogos",
    m: "emergenciólogo",
    f: "emergencióloga",
    summary:
      "El emergenciólogo atiende situaciones urgentes y potencialmente graves en las salas de emergencia. Para una emergencia real llama al 9-1-1 o acude al centro de emergencias más cercano; DoctoresRD sirve para consultas programadas.",
    treats: [
      "Traumatismos y accidentes",
      "Dolor de pecho y dificultad respiratoria",
      "Intoxicaciones",
      "Emergencias pediátricas",
      "Estabilización de pacientes graves",
      "Ecografía de emergencia",
    ],
    whenToSee: [
      "Ante una emergencia, llama al 9-1-1 sin esperar una cita",
      "Quieres una consulta de seguimiento después de una visita a emergencias",
      "Buscas orientación en primeros auxilios o prevención de accidentes",
    ],
    aka: ["médico de emergencias", "emergenciólogo", "urgencias"],
    schema: "Emergency",
  },
  {
    id: "spec-anesthesia",
    slug: "anestesiologia",
    name: "Anestesiología",
    plural: "Anestesiólogos",
    m: "anestesiólogo",
    f: "anestesióloga",
    summary:
      "El anestesiólogo se encarga de tu seguridad y comodidad durante cirugías y procedimientos: evalúa el riesgo anestésico, aplica la anestesia y controla el dolor. Muchos también atienden clínicas del dolor crónico.",
    treats: [
      "Evaluación preanestésica",
      "Anestesia general, regional y sedación",
      "Anestesia para el parto (epidural)",
      "Clínica del dolor crónico",
      "Bloqueos para el dolor",
      "Anestesia pediátrica",
    ],
    whenToSee: [
      "Te programaron una cirugía y necesitas tu evaluación preanestésica",
      "Tienes dolor crónico que no responde a tratamientos habituales",
      "Tienes dudas sobre la epidural para el parto",
    ],
    aka: ["anestesista", "anestesiólogo cerca de mí", "clínica del dolor"],
    schema: "Anesthesia",
  },
  {
    id: "spec-surgery",
    slug: "cirugia-general",
    name: "Cirugía general",
    plural: "Cirujanos generales",
    m: "cirujano general",
    f: "cirujana general",
    summary:
      "El cirujano general evalúa y opera enfermedades del abdomen, la pared abdominal, la piel y los tejidos blandos, entre otras. Muchas cirugías hoy se hacen por laparoscopía, con menos dolor y recuperación más rápida.",
    treats: [
      "Cálculos en la vesícula",
      "Hernias inguinales, umbilicales y de la pared abdominal",
      "Apendicitis",
      "Quistes, lipomas y abscesos",
      "Cirugía laparoscópica",
      "Cirugía de mama y de tiroides",
    ],
    whenToSee: [
      "Te diagnosticaron cálculos en la vesícula o una hernia",
      "Tienes un bulto que crece en la piel o en el abdomen",
      "Tu médico te recomendó una evaluación quirúrgica",
      "Quieres una segunda opinión antes de operarte",
    ],
    aka: ["cirujano cerca de mí", "cirujano laparoscopista", "cirujano general"],
    schema: "Surgical",
  },
  {
    id: "spec-plastic",
    slug: "cirugia-plastica",
    name: "Cirugía plástica",
    plural: "Cirujanos plásticos",
    m: "cirujano plástico",
    f: "cirujana plástica",
    summary:
      "El cirujano plástico realiza cirugía reconstructiva (después de accidentes, quemaduras o cáncer) y cirugía estética. Elige un especialista certificado y evalúa con calma riesgos, beneficios y expectativas.",
    treats: [
      "Cirugía estética de mamas, abdomen y contorno corporal",
      "Rinoplastia y cirugía facial",
      "Reconstrucción mamaria",
      "Quemaduras y cicatrices",
      "Cirugía de la mano",
      "Malformaciones congénitas",
    ],
    whenToSee: [
      "Necesitas reconstrucción tras un accidente, quemadura o cáncer",
      "Estás considerando una cirugía estética y quieres una evaluación seria",
      "Tienes cicatrices que limitan el movimiento o te incomodan",
    ],
    aka: ["cirujano plástico cerca de mí", "cirujana plástica", "cirugía estética"],
    schema: "PlasticSurgery",
  },
  {
    id: "spec-neurosurgery",
    slug: "neurocirugia",
    name: "Neurocirugía",
    plural: "Neurocirujanos",
    m: "neurocirujano",
    f: "neurocirujana",
    summary:
      "El neurocirujano evalúa y trata quirúrgicamente enfermedades del cerebro, la columna vertebral y los nervios, como hernias de disco, tumores o lesiones por traumatismo.",
    treats: [
      "Hernias de disco y estenosis de la columna",
      "Tumores cerebrales y de la médula",
      "Traumatismos de cráneo y columna",
      "Aneurismas y malformaciones vasculares",
      "Hidrocefalia",
      "Cirugía de nervios periféricos",
    ],
    whenToSee: [
      "Tienes una hernia de disco con dolor o debilidad que no mejora",
      "Un estudio de imagen mostró una lesión en el cerebro o la columna",
      "Tu neurólogo o traumatólogo te refirió para valoración quirúrgica",
    ],
    aka: ["neurocirujano cerca de mí", "cirujano de columna", "cirujano del cerebro"],
    schema: "Surgical",
  },
  {
    id: "spec-cardiac-surgery",
    slug: "cirugia-cardiovascular",
    name: "Cirugía cardiovascular",
    plural: "Cirujanos cardiovasculares",
    m: "cirujano cardiovascular",
    f: "cirujana cardiovascular",
    summary:
      "El cirujano cardiovascular opera el corazón y los grandes vasos sanguíneos: bypass coronario, cambio de válvulas, cirugía de la aorta y de las arterias y venas.",
    treats: [
      "Bypass coronario",
      "Reparación y reemplazo de válvulas",
      "Aneurismas de la aorta",
      "Cardiopatías congénitas",
      "Enfermedad arterial periférica",
      "Várices y enfermedad venosa",
    ],
    whenToSee: [
      "Tu cardiólogo te indicó una evaluación quirúrgica",
      "Te diagnosticaron un problema de válvulas o un aneurisma",
      "Tienes dolor en las piernas al caminar o várices complicadas",
    ],
    aka: ["cirujano cardiovascular cerca de mí", "cirujano del corazón", "cirujano vascular"],
    schema: "Cardiovascular",
  },
  {
    id: "spec-peds-surgery",
    slug: "cirugia-pediatrica",
    name: "Cirugía pediátrica",
    plural: "Cirujanos pediátricos",
    m: "cirujano pediatra",
    f: "cirujana pediatra",
    summary:
      "El cirujano pediatra opera a recién nacidos, niños y adolescentes, con técnicas y cuidados adaptados a su edad.",
    treats: [
      "Hernias inguinales y umbilicales en niños",
      "Testículo no descendido",
      "Apendicitis",
      "Malformaciones congénitas",
      "Fimosis",
      "Tumores en la infancia",
    ],
    whenToSee: [
      "Tu pediatra detectó una hernia o un testículo no descendido",
      "Tu hijo necesita una cirugía y quieres un especialista en niños",
      "Quieres una segunda opinión sobre una cirugía infantil",
    ],
    aka: ["cirujano infantil", "cirujano de niños", "cirujano pediatra cerca de mí"],
    schema: "Surgical",
  },
  {
    id: "spec-radiology",
    slug: "radiologia",
    name: "Radiología",
    plural: "Radiólogos",
    m: "radiólogo",
    f: "radióloga",
    summary:
      "El radiólogo realiza e interpreta estudios de imagen —radiografías, sonografías, mamografías, tomografías y resonancias— y algunos procedimientos guiados por imagen.",
    treats: [
      "Sonografías (ecografías) abdominales, obstétricas y de tiroides",
      "Mamografías",
      "Tomografías y resonancias magnéticas",
      "Radiografías",
      "Biopsias guiadas por imagen",
      "Radiología intervencionista",
    ],
    whenToSee: [
      "Tu médico te indicó un estudio de imagen",
      "Toca tu mamografía de control",
      "Necesitas una biopsia guiada por sonografía o tomografía",
    ],
    aka: ["sonografista", "radiólogo cerca de mí", "imágenes médicas", "sonografía"],
    schema: "Radiography",
  },
  {
    id: "spec-pathology",
    slug: "anatomia-patologica",
    name: "Anatomía patológica",
    plural: "Patólogos",
    m: "patólogo",
    f: "patóloga",
    summary:
      "El patólogo analiza al microscopio biopsias, citologías y piezas quirúrgicas para confirmar diagnósticos, como el Papanicolaou o una biopsia de un tumor. Su informe guía el tratamiento de tus otros médicos.",
    treats: [
      "Biopsias de piel, mama, próstata y otros órganos",
      "Citología y Papanicolaou",
      "Estudio de piezas quirúrgicas",
      "Inmunohistoquímica y patología molecular",
      "Segunda opinión de láminas",
    ],
    whenToSee: [
      "Te hicieron una biopsia y necesitas el estudio",
      "Quieres una segunda opinión sobre un resultado de patología",
      "Tu médico te pidió revisar tus laminillas en otro laboratorio",
    ],
    aka: ["patólogo cerca de mí", "laboratorio de patología", "biopsias"],
    schema: "Pathology",
  },
  {
    id: "spec-icu",
    slug: "medicina-critica",
    name: "Medicina crítica",
    plural: "Intensivistas",
    m: "intensivista",
    f: "intensivista",
    summary:
      "El intensivista atiende a pacientes en estado grave en las unidades de cuidados intensivos (UCI). Fuera de la UCI puede dar consultas de seguimiento a pacientes que estuvieron ingresados.",
    treats: [
      "Pacientes en cuidados intensivos",
      "Insuficiencia respiratoria y ventilación mecánica",
      "Sepsis e infecciones graves",
      "Cuidados posoperatorios complejos",
      "Seguimiento después de una estancia en la UCI",
    ],
    whenToSee: [
      "Un familiar está o estuvo en la UCI y necesitas orientación",
      "Necesitas seguimiento tras una enfermedad grave",
      "Ante una emergencia, llama al 9-1-1",
    ],
    aka: ["médico intensivista", "cuidados intensivos", "UCI"],
  },
  {
    id: "spec-nutrition",
    slug: "nutricion",
    name: "Nutrición",
    plural: "Nutriólogos y nutricionistas",
    m: "nutriólogo",
    f: "nutricionista",
    summary:
      "El especialista en nutrición diseña planes de alimentación personalizados para bajar o subir de peso, controlar enfermedades como la diabetes o la hipertensión, y mejorar el rendimiento deportivo.",
    treats: [
      "Sobrepeso y obesidad",
      "Plan de alimentación para diabetes, colesterol o hipertensión",
      "Nutrición en el embarazo y la lactancia",
      "Alimentación infantil",
      "Nutrición deportiva",
      "Trastornos de la conducta alimentaria (junto a salud mental)",
    ],
    whenToSee: [
      "Quieres bajar de peso de forma segura y sostenible",
      "Te diagnosticaron diabetes, prediabetes o colesterol alto",
      "Estás embarazada o amamantando y quieres orientación",
      "Haces deporte y quieres mejorar tu alimentación",
    ],
    aka: ["nutricionista cerca de mí", "nutriólogo", "nutrióloga", "dietista"],
    schema: "DietNutrition",
  },
  {
    id: "spec-dentistry",
    slug: "odontologia",
    name: "Odontología",
    plural: "Odontólogos (dentistas)",
    m: "odontólogo",
    f: "odontóloga",
    summary:
      "El odontólogo o dentista cuida la salud de los dientes, las encías y la boca: limpiezas, caries, tratamientos de conducto, ortodoncia, implantes y estética dental.",
    treats: [
      "Limpieza dental y prevención de caries",
      "Empastes (resinas) y tratamientos de conducto",
      "Ortodoncia (brackets y alineadores)",
      "Implantes y prótesis dentales",
      "Enfermedad de las encías",
      "Blanqueamiento y odontología estética",
    ],
    whenToSee: [
      "Hace más de seis meses de tu última limpieza",
      "Tienes dolor de muela, sensibilidad o sangrado de encías",
      "Quieres corregir la posición de los dientes",
      "Te falta una pieza dental y quieres reponerla",
    ],
    aka: ["dentista", "dentista cerca de mí", "odontóloga", "ortodoncista"],
    schema: "Dentistry",
  },
];

export const SPECIALTY_BY_SLUG: Record<string, SpecialtySeo> = Object.fromEntries(
  SPECIALTIES_SEO.map((s) => [s.slug, s])
);
export const SPECIALTY_BY_ID: Record<string, SpecialtySeo> = Object.fromEntries(
  SPECIALTIES_SEO.map((s) => [s.id, s])
);

export function specialtyPath(s: Pick<SpecialtySeo, "slug">, citySlug?: string): string {
  return citySlug ? `/especialidades/${s.slug}/${citySlug}` : `/especialidades/${s.slug}`;
}

/** "neurólogo" / "neuróloga" (or one word when both are the same). */
export function genderPair(s: SpecialtySeo): string {
  return s.m === s.f ? s.m : `${s.m} o ${s.f}`;
}
