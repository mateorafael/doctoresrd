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
  spec("spec-general", "General Practice", "Medicina general"),
  spec("spec-family", "Family Medicine", "Medicina familiar"),
  spec("spec-internal", "Internal Medicine", "Medicina interna"),
  spec("spec-pediatrics", "Pediatrics", "Pediatría", [
    ["sub-neonatology", "Neonatology", "Neonatología"],
    ["sub-pediatric-cardio", "Pediatric Cardiology", "Cardiología pediátrica"],
  ]),
  spec("spec-cardiology", "Cardiology", "Cardiología", [
    ["sub-interventional", "Interventional Cardiology", "Cardiología intervencionista"],
    ["sub-electrophysiology", "Electrophysiology", "Electrofisiología"],
  ]),
  spec("spec-dermatology", "Dermatology", "Dermatología", [
    ["sub-cosmetic-derm", "Cosmetic Dermatology", "Dermatología cosmética"],
  ]),
  spec("spec-obgyn", "Obstetrics & Gynecology", "Ginecología y obstetricia", [
    ["sub-maternal-fetal", "Maternal-Fetal Medicine", "Medicina materno-fetal"],
  ]),
  spec("spec-neurology", "Neurology", "Neurología"),
  spec("spec-psychiatry", "Psychiatry", "Psiquiatría"),
  spec("spec-psychology", "Clinical Psychology", "Psicología clínica"),
  spec("spec-ophthalmology", "Ophthalmology", "Oftalmología"),
  spec("spec-ent", "Otolaryngology", "Otorrinolaringología"),
  spec("spec-ortho", "Orthopedics & Traumatology", "Traumatología y ortopedia"),
  spec("spec-urology", "Urology", "Urología"),
  spec("spec-nephrology", "Nephrology", "Nefrología"),
  spec("spec-endocrinology", "Endocrinology", "Endocrinología"),
  spec("spec-gastro", "Gastroenterology", "Gastroenterología"),
  spec("spec-pulmonology", "Pulmonology", "Neumología"),
  spec("spec-rheumatology", "Rheumatology", "Reumatología"),
  spec("spec-oncology", "Oncology", "Oncología"),
  spec("spec-hematology", "Hematology", "Hematología"),
  spec("spec-allergy", "Allergy & Immunology", "Alergología"),
  spec("spec-infectious", "Infectious Disease", "Infectología"),
  spec("spec-geriatrics", "Geriatrics", "Geriatría"),
  spec("spec-rehab", "Physical Medicine & Rehab", "Medicina física y rehabilitación"),
  spec("spec-sports", "Sports Medicine", "Medicina del deporte"),
  spec("spec-emergency", "Emergency Medicine", "Medicina de emergencia"),
  spec("spec-anesthesia", "Anesthesiology", "Anestesiología"),
  spec("spec-surgery", "General Surgery", "Cirugía general"),
  spec("spec-plastic", "Plastic Surgery", "Cirugía plástica"),
  spec("spec-neurosurgery", "Neurosurgery", "Neurocirugía"),
  spec("spec-cardiac-surgery", "Cardiovascular Surgery", "Cirugía cardiovascular"),
  spec("spec-peds-surgery", "Pediatric Surgery", "Cirugía pediátrica"),
  spec("spec-radiology", "Radiology", "Radiología"),
  spec("spec-pathology", "Pathology", "Anatomía patológica"),
  spec("spec-icu", "Critical Care", "Medicina crítica"),
  spec("spec-nutrition", "Nutrition", "Nutrición"),
  spec("spec-dentistry", "Dentistry", "Odontología", [
    ["sub-general-dentistry", "General Dentistry", "Odontología general"],
    ["sub-orthodontics", "Orthodontics", "Ortodoncia"],
    ["sub-endodontics", "Endodontics", "Endodoncia"],
    ["sub-periodontics", "Periodontics", "Periodoncia"],
    ["sub-oral-surgery", "Oral Surgery", "Cirugía oral"],
    ["sub-pediatric-dentistry", "Pediatric Dentistry", "Odontopediatría"],
    ["sub-implants", "Implantology", "Implantología"],
    ["sub-prosthodontics", "Prosthodontics", "Prostodoncia"],
  ]),
];

export const REVIEW_TAG_IDS = ["puntualidad", "amabilidad", "explicacion"] as const;
export type ReviewTagId = (typeof REVIEW_TAG_IDS)[number];

export const HIGHLY_RATED_MIN_COUNT = 10;
export const HIGHLY_RATED_MIN_AVG = 4.5;
export const PUNCTUAL_TAG = "puntualidad";
export const PUNCTUAL_MIN_REVIEWS = 3;
