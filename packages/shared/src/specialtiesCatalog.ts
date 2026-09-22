import type { Specialty, Subspecialty } from "./index";

function spec(
  id: string,
  name: string,
  nameEs: string,
  subs: [string, string, string][] = []
): Specialty {
  const subspecialties: Subspecialty[] = subs.map(([sid, sname, snameEs]) => ({
    id: sid,
    specialtyId: id,
    name: sname,
    nameEs: snameEs,
  }));
  return { id, name, nameEs, subspecialties };
}

/** Full catalog for search + doctor dropdowns (shown even with 0 doctors). */
export const SPECIALTY_CATALOG: Specialty[] = [
  spec("spec-general", "General Practice", "Medicina general", [
    ["sub-general-adult", "Adult Primary Care", "Atención primaria del adulto"],
    ["sub-general-preventive", "Preventive Medicine", "Medicina preventiva"],
    ["sub-general-occupational", "Occupational Medicine", "Medicina laboral"],
  ]),
  spec("spec-family", "Family Medicine", "Medicina familiar", [
    ["sub-family-geriatric", "Geriatric Family Medicine", "Medicina familiar geriátrica"],
    ["sub-family-adolescent", "Adolescent Medicine", "Medicina del adolescente"],
    ["sub-family-palliative", "Palliative Care", "Cuidados paliativos"],
  ]),
  spec("spec-internal", "Internal Medicine", "Medicina interna", [
    ["sub-internal-hospitalist", "Hospital Medicine", "Medicina hospitalaria"],
    ["sub-internal-geriatric", "Geriatric Internal Medicine", "Medicina interna geriátrica"],
    ["sub-internal-palliative", "Palliative Internal Medicine", "Cuidados paliativos internos"],
  ]),
  spec("spec-pediatrics", "Pediatrics", "Pediatría", [
    ["sub-neonatology", "Neonatology", "Neonatología"],
    ["sub-pediatric-cardio", "Pediatric Cardiology", "Cardiología pediátrica"],
    ["sub-pediatric-neuro", "Pediatric Neurology", "Neurología pediátrica"],
    ["sub-pediatric-endo", "Pediatric Endocrinology", "Endocrinología pediátrica"],
    ["sub-pediatric-gastro", "Pediatric Gastroenterology", "Gastroenterología pediátrica"],
    ["sub-pediatric-pulm", "Pediatric Pulmonology", "Neumología pediátrica"],
    ["sub-pediatric-hemato", "Pediatric Hematology-Oncology", "Hemato-oncología pediátrica"],
    ["sub-pediatric-infect", "Pediatric Infectious Disease", "Infectología pediátrica"],
    ["sub-pediatric-nephro", "Pediatric Nephrology", "Nefrología pediátrica"],
    ["sub-pediatric-rheum", "Pediatric Rheumatology", "Reumatología pediátrica"],
    ["sub-pediatric-icu", "Pediatric Critical Care", "Cuidados intensivos pediátricos"],
    ["sub-pediatric-allergy", "Pediatric Allergy & Immunology", "Alergología pediátrica"],
    ["sub-pediatric-devel", "Developmental-Behavioral Pediatrics", "Pediatría del desarrollo"],
    ["sub-pediatric-adolescent", "Adolescent Medicine", "Medicina del adolescente"],
  ]),
  spec("spec-cardiology", "Cardiology", "Cardiología", [
    ["sub-interventional", "Interventional Cardiology", "Cardiología intervencionista"],
    ["sub-electrophysiology", "Electrophysiology", "Electrofisiología"],
    ["sub-hemodynamics", "Hemodynamics", "Hemodinámica"],
    ["sub-heart-failure", "Heart Failure", "Insuficiencia cardíaca"],
    ["sub-cardiac-imaging", "Cardiac Imaging", "Imagen cardiovascular"],
    ["sub-preventive-cardio", "Preventive Cardiology", "Cardiología preventiva"],
    ["sub-cardio-oncology", "Cardio-Oncology", "Cardio-oncología"],
    ["sub-structural-heart", "Structural Heart Disease", "Cardiopatía estructural"],
    ["sub-nuclear-cardio", "Nuclear Cardiology", "Cardiología nuclear"],
  ]),
  spec("spec-dermatology", "Dermatology", "Dermatología", [
    ["sub-cosmetic-derm", "Cosmetic Dermatology", "Dermatología cosmética"],
    ["sub-dermato-surgery", "Dermatologic Surgery", "Cirugía dermatológica"],
    ["sub-pediatric-derm", "Pediatric Dermatology", "Dermatología pediátrica"],
    ["sub-dermato-path", "Dermatopathology", "Dermatopatología"],
    ["sub-dermato-oncology", "Dermatologic Oncology", "Oncología dermatológica"],
    ["sub-trichology", "Trichology", "Tricología"],
  ]),
  spec("spec-obgyn", "Obstetrics & Gynecology", "Ginecología y obstetricia", [
    ["sub-maternal-fetal", "Maternal-Fetal Medicine", "Medicina materno-fetal"],
    ["sub-repro-endo", "Reproductive Endocrinology", "Endocrinología reproductiva"],
    ["sub-gyn-oncology", "Gynecologic Oncology", "Oncología ginecológica"],
    ["sub-urogyn", "Urogynecology", "Uroginecología"],
    ["sub-minimally-invasive-gyn", "Minimally Invasive Gynecology", "Ginecología mínimamente invasiva"],
    ["sub-family-planning", "Family Planning", "Planificación familiar"],
  ]),
  spec("spec-neurology", "Neurology", "Neurología", [
    ["sub-epilepsy", "Epilepsy", "Epilepsia"],
    ["sub-stroke", "Stroke / Vascular Neurology", "Neurología vascular / ictus"],
    ["sub-movement", "Movement Disorders", "Trastornos del movimiento"],
    ["sub-neuro-muscular", "Neuromuscular Medicine", "Medicina neuromuscular"],
    ["sub-headache", "Headache Medicine", "Cefaleas"],
    ["sub-neuro-icu", "Neurocritical Care", "Cuidados neurocríticos"],
    ["sub-ms", "Multiple Sclerosis", "Esclerosis múltiple"],
    ["sub-sleep-neuro", "Sleep Neurology", "Neurología del sueño"],
  ]),
  spec("spec-psychiatry", "Psychiatry", "Psiquiatría", [
    ["sub-child-psychiatry", "Child & Adolescent Psychiatry", "Psiquiatría infantil y del adolescente"],
    ["sub-geriatric-psych", "Geriatric Psychiatry", "Psiquiatría geriátrica"],
    ["sub-addiction-psych", "Addiction Psychiatry", "Psiquiatría de adicciones"],
    ["sub-consult-liaison", "Consultation-Liaison Psychiatry", "Psiquiatría de enlace"],
    ["sub-forensic-psych", "Forensic Psychiatry", "Psiquiatría forense"],
    ["sub-psychotherapy", "Psychotherapy", "Psicoterapia"],
  ]),
  spec("spec-psychology", "Clinical Psychology", "Psicología clínica", [
    ["sub-psych-child", "Child Psychology", "Psicología infantil"],
    ["sub-psych-neuro", "Neuropsychology", "Neuropsicología"],
    ["sub-psych-health", "Health Psychology", "Psicología de la salud"],
    ["sub-psych-couple", "Couples & Family Therapy", "Terapia de pareja y familiar"],
    ["sub-psych-cbt", "Cognitive Behavioral Therapy", "Terapia cognitivo-conductual"],
  ]),
  spec("spec-ophthalmology", "Ophthalmology", "Oftalmología", [
    ["sub-retina", "Retina & Vitreous", "Retina y vítreo"],
    ["sub-glaucoma", "Glaucoma", "Glaucoma"],
    ["sub-cornea", "Cornea & Refractive Surgery", "Córnea y cirugía refractiva"],
    ["sub-oculoplastics", "Oculoplastics", "Oculoplástica"],
    ["sub-pediatric-ophtho", "Pediatric Ophthalmology", "Oftalmología pediátrica"],
    ["sub-uveitis", "Uveitis", "Uveítis"],
    ["sub-cataract", "Cataract Surgery", "Cirugía de cataratas"],
  ]),
  spec("spec-ent", "Otolaryngology", "Otorrinolaringología", [
    ["sub-otology", "Otology / Neurotology", "Otología / neurotología"],
    ["sub-rhinology", "Rhinology", "Rinología"],
    ["sub-laryngology", "Laryngology", "Laringología"],
    ["sub-head-neck", "Head & Neck Surgery", "Cirugía de cabeza y cuello"],
    ["sub-pediatric-ent", "Pediatric Otolaryngology", "ORL pediátrica"],
    ["sub-facial-plastics", "Facial Plastic Surgery", "Cirugía plástica facial"],
    ["sub-sleep-ent", "Sleep Surgery", "Cirugía del sueño"],
  ]),
  spec("spec-ortho", "Orthopedics & Traumatology", "Traumatología y ortopedia", [
    ["sub-ortho-sports", "Sports Orthopedics", "Ortopedia deportiva"],
    ["sub-ortho-spine", "Spine Surgery", "Cirugía de columna"],
    ["sub-ortho-joint", "Joint Replacement", "Reemplazo articular"],
    ["sub-ortho-hand", "Hand Surgery", "Cirugía de la mano"],
    ["sub-ortho-foot", "Foot & Ankle", "Pie y tobillo"],
    ["sub-ortho-trauma", "Orthopedic Trauma", "Trauma ortopédico"],
    ["sub-ortho-pediatric", "Pediatric Orthopedics", "Ortopedia pediátrica"],
    ["sub-ortho-shoulder", "Shoulder & Elbow", "Hombro y codo"],
  ]),
  spec("spec-urology", "Urology", "Urología", [
    ["sub-uro-oncology", "Urologic Oncology", "Oncología urológica"],
    ["sub-endo-urology", "Endourology", "Endourología"],
    ["sub-female-urology", "Female Urology", "Urología femenina"],
    ["sub-pediatric-uro", "Pediatric Urology", "Urología pediátrica"],
    ["sub-andrology", "Andrology", "Andrología"],
    ["sub-reconstructive-uro", "Reconstructive Urology", "Urología reconstructiva"],
  ]),
  spec("spec-nephrology", "Nephrology", "Nefrología", [
    ["sub-dialysis", "Dialysis", "Diálisis"],
    ["sub-transplant-nephro", "Transplant Nephrology", "Nefrología de trasplante"],
    ["sub-interventional-nephro", "Interventional Nephrology", "Nefrología intervencionista"],
    ["sub-pediatric-nephro-adult", "Pediatric Nephrology", "Nefrología pediátrica"],
  ]),
  spec("spec-endocrinology", "Endocrinology", "Endocrinología", [
    ["sub-diabetes", "Diabetes", "Diabetes"],
    ["sub-thyroid", "Thyroid Disorders", "Trastornos tiroideos"],
    ["sub-obesity-endo", "Obesity Medicine", "Medicina de la obesidad"],
    ["sub-reproductive-endo", "Reproductive Endocrinology", "Endocrinología reproductiva"],
    ["sub-adrenal", "Adrenal Disorders", "Trastornos adrenales"],
    ["sub-pituitary", "Pituitary Disorders", "Trastornos hipofisarios"],
  ]),
  spec("spec-gastro", "Gastroenterology", "Gastroenterología", [
    ["sub-hepatology", "Hepatology", "Hepatología"],
    ["sub-ibd", "Inflammatory Bowel Disease", "Enfermedad inflamatoria intestinal"],
    ["sub-advanced-endo", "Advanced Endoscopy", "Endoscopia avanzada"],
    ["sub-pancreatology", "Pancreatology", "Pancreatología"],
    ["sub-neurogastro", "Neurogastroenterology", "Neurogastroenterología"],
    ["sub-transplant-hepato", "Transplant Hepatology", "Hepatología de trasplante"],
  ]),
  spec("spec-pulmonology", "Pulmonology", "Neumología", [
    ["sub-pulm-icu", "Pulmonary Critical Care", "Cuidados intensivos respiratorios"],
    ["sub-sleep-medicine", "Sleep Medicine", "Medicina del sueño"],
    ["sub-interventional-pulm", "Interventional Pulmonology", "Neumología intervencionista"],
    ["sub-asthma-copd", "Asthma & COPD", "Asma y EPOC"],
    ["sub-ild", "Interstitial Lung Disease", "Enfermedad pulmonar intersticial"],
  ]),
  spec("spec-rheumatology", "Rheumatology", "Reumatología", [
    ["sub-lupus", "Lupus & Autoimmune", "Lupus y autoinmunidad"],
    ["sub-arthritis", "Inflammatory Arthritis", "Artritis inflamatoria"],
    ["sub-osteoporosis", "Osteoporosis", "Osteoporosis"],
    ["sub-pediatric-rheum-adult", "Pediatric Rheumatology", "Reumatología pediátrica"],
  ]),
  spec("spec-oncology", "Oncology", "Oncología", [
    ["sub-med-oncology", "Medical Oncology", "Oncología médica"],
    ["sub-rad-oncology", "Radiation Oncology", "Oncología radioterápica"],
    ["sub-breast-oncology", "Breast Oncology", "Oncología de mama"],
    ["sub-gi-oncology", "Gastrointestinal Oncology", "Oncología digestiva"],
    ["sub-heme-oncology", "Hematologic Oncology", "Oncología hematológica"],
    ["sub-palliative-oncology", "Palliative Oncology", "Oncología paliativa"],
  ]),
  spec("spec-hematology", "Hematology", "Hematología", [
    ["sub-coagulation", "Coagulation Disorders", "Trastornos de coagulación"],
    ["sub-hemoglobinopathy", "Hemoglobinopathies", "Hemoglobinopatías"],
    ["sub-bone-marrow", "Bone Marrow Transplant", "Trasplante de médula ósea"],
    ["sub-malignant-heme", "Malignant Hematology", "Hematología maligna"],
  ]),
  spec("spec-allergy", "Allergy & Immunology", "Alergología", [
    ["sub-food-allergy", "Food Allergy", "Alergia alimentaria"],
    ["sub-asthma-allergy", "Asthma & Allergic Rhinitis", "Asma y rinitis alérgica"],
    ["sub-immunodeficiency", "Immunodeficiency", "Inmunodeficiencias"],
    ["sub-drug-allergy", "Drug Allergy", "Alergia a medicamentos"],
  ]),
  spec("spec-infectious", "Infectious Disease", "Infectología", [
    ["sub-hiv", "HIV Medicine", "Medicina del VIH"],
    ["sub-tropical", "Tropical Medicine", "Medicina tropical"],
    ["sub-travel-med", "Travel Medicine", "Medicina del viajero"],
    ["sub-hospital-infect", "Hospital Epidemiology", "Epidemiología hospitalaria"],
    ["sub-transplant-infect", "Transplant Infectious Disease", "Infectología de trasplante"],
  ]),
  spec("spec-geriatrics", "Geriatrics", "Geriatría", [
    ["sub-geri-memory", "Memory Disorders", "Trastornos de memoria"],
    ["sub-geri-falls", "Falls & Frailty", "Caídas y fragilidad"],
    ["sub-geri-palliative", "Geriatric Palliative Care", "Cuidados paliativos geriátricos"],
  ]),
  spec("spec-rehab", "Physical Medicine & Rehab", "Medicina física y rehabilitación", [
    ["sub-rehab-neuro", "Neurorehabilitation", "Neurorrehabilitación"],
    ["sub-rehab-spine", "Spine Rehabilitation", "Rehabilitación de columna"],
    ["sub-rehab-pain", "Pain Rehabilitation", "Rehabilitación del dolor"],
    ["sub-rehab-pediatric", "Pediatric Rehabilitation", "Rehabilitación pediátrica"],
    ["sub-rehab-sports", "Sports Rehabilitation", "Rehabilitación deportiva"],
  ]),
  spec("spec-sports", "Sports Medicine", "Medicina del deporte", [
    ["sub-sports-ortho", "Orthopedic Sports Medicine", "Medicina deportiva ortopédica"],
    ["sub-sports-primary", "Primary Care Sports Medicine", "Medicina deportiva primaria"],
    ["sub-sports-concussion", "Concussion Management", "Manejo de conmoción"],
  ]),
  spec("spec-emergency", "Emergency Medicine", "Medicina de emergencia", [
    ["sub-em-peds", "Pediatric Emergency Medicine", "Emergencias pediátricas"],
    ["sub-em-critical", "Emergency Critical Care", "Cuidados críticos de emergencia"],
    ["sub-em-ultrasound", "Emergency Ultrasound", "Ecografía de emergencia"],
    ["sub-em-toxicology", "Medical Toxicology", "Toxicología médica"],
  ]),
  spec("spec-anesthesia", "Anesthesiology", "Anestesiología", [
    ["sub-anesthesia-cardiac", "Cardiac Anesthesiology", "Anestesia cardíaca"],
    ["sub-anesthesia-pediatric", "Pediatric Anesthesiology", "Anestesia pediátrica"],
    ["sub-anesthesia-pain", "Pain Medicine", "Medicina del dolor"],
    ["sub-anesthesia-ob", "Obstetric Anesthesiology", "Anestesia obstétrica"],
    ["sub-anesthesia-regional", "Regional Anesthesiology", "Anestesia regional"],
    ["sub-anesthesia-icu", "Critical Care Anesthesiology", "Anestesia en cuidados críticos"],
  ]),
  spec("spec-surgery", "General Surgery", "Cirugía general", [
    ["sub-surgery-colorectal", "Colorectal Surgery", "Cirugía colorrectal"],
    ["sub-surgery-hepatobiliary", "Hepatobiliary Surgery", "Cirugía hepatobiliar"],
    ["sub-surgery-breast", "Breast Surgery", "Cirugía de mama"],
    ["sub-surgery-trauma", "Trauma Surgery", "Cirugía de trauma"],
    ["sub-surgery-minimally", "Minimally Invasive Surgery", "Cirugía mínimamente invasiva"],
    ["sub-surgery-endocrine", "Endocrine Surgery", "Cirugía endocrina"],
    ["sub-surgery-transplant", "Transplant Surgery", "Cirugía de trasplante"],
  ]),
  spec("spec-plastic", "Plastic Surgery", "Cirugía plástica", [
    ["sub-plastic-cosmetic", "Cosmetic Plastic Surgery", "Cirugía plástica estética"],
    ["sub-plastic-reconstructive", "Reconstructive Surgery", "Cirugía reconstructiva"],
    ["sub-plastic-hand", "Hand Surgery", "Cirugía de la mano"],
    ["sub-plastic-burn", "Burn Surgery", "Cirugía de quemados"],
    ["sub-plastic-craniofacial", "Craniofacial Surgery", "Cirugía craneofacial"],
  ]),
  spec("spec-neurosurgery", "Neurosurgery", "Neurocirugía", [
    ["sub-ns-spine", "Spine Neurosurgery", "Neurocirugía de columna"],
    ["sub-ns-vascular", "Vascular Neurosurgery", "Neurocirugía vascular"],
    ["sub-ns-tumor", "Surgical Neuro-Oncology", "Neuro-oncología quirúrgica"],
    ["sub-ns-pediatric", "Pediatric Neurosurgery", "Neurocirugía pediátrica"],
    ["sub-ns-functional", "Functional Neurosurgery", "Neurocirugía funcional"],
  ]),
  spec("spec-cardiac-surgery", "Cardiovascular Surgery", "Cirugía cardiovascular", [
    ["sub-cs-adult", "Adult Cardiac Surgery", "Cirugía cardíaca del adulto"],
    ["sub-cs-congenital", "Congenital Heart Surgery", "Cirugía cardíaca congénita"],
    ["sub-cs-vascular", "Vascular Surgery", "Cirugía vascular"],
    ["sub-cs-transplant", "Heart Transplant Surgery", "Cirugía de trasplante cardíaco"],
  ]),
  spec("spec-peds-surgery", "Pediatric Surgery", "Cirugía pediátrica", [
    ["sub-ps-neonatal", "Neonatal Surgery", "Cirugía neonatal"],
    ["sub-ps-oncologic", "Pediatric Surgical Oncology", "Oncología quirúrgica pediátrica"],
    ["sub-ps-urologic", "Pediatric Urologic Surgery", "Cirugía urológica pediátrica"],
  ]),
  spec("spec-radiology", "Radiology", "Radiología", [
    ["sub-rad-interventional", "Interventional Radiology", "Radiología intervencionista"],
    ["sub-rad-neuro", "Neuroradiology", "Neuroradiología"],
    ["sub-rad-breast", "Breast Imaging", "Imagen mamaria"],
    ["sub-rad-musculo", "Musculoskeletal Radiology", "Radiología musculoesquelética"],
    ["sub-rad-pediatric", "Pediatric Radiology", "Radiología pediátrica"],
    ["sub-rad-nuclear", "Nuclear Medicine", "Medicina nuclear"],
    ["sub-rad-abdominal", "Abdominal Imaging", "Imagen abdominal"],
  ]),
  spec("spec-pathology", "Pathology", "Anatomía patológica", [
    ["sub-path-surgical", "Surgical Pathology", "Patología quirúrgica"],
    ["sub-path-cytology", "Cytopathology", "Citopatología"],
    ["sub-path-heme", "Hematopathology", "Hematopatología"],
    ["sub-path-molecular", "Molecular Pathology", "Patología molecular"],
    ["sub-path-forensic", "Forensic Pathology", "Patología forense"],
  ]),
  spec("spec-icu", "Critical Care", "Medicina crítica", [
    ["sub-icu-medical", "Medical Intensive Care", "Cuidados intensivos médicos"],
    ["sub-icu-surgical", "Surgical Intensive Care", "Cuidados intensivos quirúrgicos"],
    ["sub-icu-neuro", "Neurocritical Care", "Cuidados neurocríticos"],
    ["sub-icu-cardiac", "Cardiac Intensive Care", "Cuidados intensivos cardíacos"],
  ]),
  spec("spec-nutrition", "Nutrition", "Nutrición", [
    ["sub-nutrition-clinical", "Clinical Nutrition", "Nutrición clínica"],
    ["sub-nutrition-sports", "Sports Nutrition", "Nutrición deportiva"],
    ["sub-nutrition-pediatric", "Pediatric Nutrition", "Nutrición pediátrica"],
    ["sub-nutrition-obesity", "Obesity Nutrition", "Nutrición en obesidad"],
  ]),
  spec("spec-dentistry", "Dentistry", "Odontología", [
    ["sub-general-dentistry", "General Dentistry", "Odontología general"],
    ["sub-orthodontics", "Orthodontics", "Ortodoncia"],
    ["sub-endodontics", "Endodontics", "Endodoncia"],
    ["sub-periodontics", "Periodontics", "Periodoncia"],
    ["sub-oral-surgery", "Oral Surgery", "Cirugía oral"],
    ["sub-pediatric-dentistry", "Pediatric Dentistry", "Odontopediatría"],
    ["sub-implants", "Implantology", "Implantología"],
    ["sub-prosthodontics", "Prosthodontics", "Prostodoncia"],
    ["sub-oral-pathology", "Oral Pathology", "Patología oral"],
    ["sub-oral-radiology", "Oral & Maxillofacial Radiology", "Radiología oral y maxilofacial"],
    ["sub-cosmetic-dentistry", "Cosmetic Dentistry", "Odontología estética"],
    ["sub-tmj", "TMD / Orofacial Pain", "ATM / dolor orofacial"],
    ["sub-maxillofacial", "Oral & Maxillofacial Surgery", "Cirugía oral y maxilofacial"],
  ]),
];

/** Lookup specialty by id. */
export function findSpecialty(id: string): Specialty | undefined {
  return SPECIALTY_CATALOG.find((s) => s.id === id);
}

/** Lookup subspecialty by id (optionally scoped to a specialty). */
export function findSubspecialty(
  id: string,
  specialtyId?: string
): Subspecialty | undefined {
  for (const s of SPECIALTY_CATALOG) {
    if (specialtyId && s.id !== specialtyId) continue;
    const sub = s.subspecialties.find((x) => x.id === id);
    if (sub) return sub;
  }
  return undefined;
}

/** Total number of subspecialties across the catalog. */
export function countSubspecialties(): number {
  return SPECIALTY_CATALOG.reduce((n, s) => n + s.subspecialties.length, 0);
}
