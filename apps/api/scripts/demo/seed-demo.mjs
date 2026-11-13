#!/usr/bin/env node
/**
 * Demo seed (idempotent): fills the isolated demo copy (demo.doctoresrd.com) with fake
 * Dominican doctors, patients, dependents, a pharmacy, a lab, schedules, appointments,
 * clinical records, lab/pharmacy fulfillment and reviews, through the public HTTP API
 * (so every real validation and flow runs). Re-running updates/skips what exists.
 *
 *   DEMO_API_URL=https://demo-api.doctoresrd.com \
 *   DEMO_ADMIN_USERNAME=... DEMO_ADMIN_PASSWORD=... DEMO_PASSWORD=... \
 *   node apps/api/scripts/demo/seed-demo.mjs [--logins /workspace/.secrets/demo-logins.md]
 *
 * Safety: it refuses to run unless GET /health says `demoMode: true` (only the demo API
 * has DEMO_MODE), and never talks to a production host. Fake data only: @demo.doctoresrd.com
 * e-mails, 555 phone numbers, cédulas 031-99xxxxx with a valid check digit. Nothing here
 * is printed except progress; passwords come from the environment and go only to --logins.
 */
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DOCTOR_DATA } from "./doctordata.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const API = (process.env.DEMO_API_URL ?? "").replace(/\/+$/, "");
const ADMIN_USER = process.env.DEMO_ADMIN_USERNAME ?? "";
const ADMIN_PASS = process.env.DEMO_ADMIN_PASSWORD ?? "";
const PW = process.env.DEMO_PASSWORD ?? "";
const loginsIdx = process.argv.indexOf("--logins");
const LOGINS_FILE = loginsIdx > 0 ? process.argv[loginsIdx + 1] : "";
const cast = JSON.parse(readFileSync(join(HERE, "cast.json"), "utf8"));
const reviewsPlan = JSON.parse(readFileSync(join(HERE, "reviews.json"), "utf8"));
const asset = (f) => readFileSync(join(HERE, "assets", f)).toString("base64");

const log = (...a) => console.log("[demo-seed]", ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function die(msg) {
  console.error(`[demo-seed] ${msg}`);
  process.exit(1);
}
if (!API || !ADMIN_USER || !ADMIN_PASS || PW.length < 12) die("set DEMO_API_URL, DEMO_ADMIN_USERNAME, DEMO_ADMIN_PASSWORD and DEMO_PASSWORD (≥12 chars)");
{
  const host = new URL(API).hostname.toLowerCase();
  if (["www.doctoresrd.com", "api.doctoresrd.com", "doctoresrd.com"].includes(host)) die(`refusing to seed the production host ${host}`);
}

let ipn = 0;
const nextIp = () => `10.${77 + Math.floor(ipn / 250)}.${ipn++ % 250}.${((ipn * 7) % 250) + 1}`;

async function call(path, { method, token, json, ip } = {}) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(API + path, {
      method: method ?? (json !== undefined ? "POST" : "GET"),
      headers: {
        ...(json !== undefined ? { "content-type": "application/json" } : {}),
        ...(token ? { authorization: "Bearer " + token } : {}),
        ...(ip ? { "x-forwarded-for": ip } : {}),
      },
      body: json !== undefined ? JSON.stringify(json) : undefined,
    });
    const text = await r.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      /* not json */
    }
    if (r.status === 429 && attempt < 30) {
      const wait = Math.min(Number(r.headers.get("retry-after") ?? 30), 300);
      log(`429 on ${path}, waiting ${wait}s`);
      await sleep(wait * 1000);
      continue;
    }
    return { status: r.status, body, text };
  }
}
const ok = (r, what) => {
  if (r.status >= 300) throw new Error(`${what}: HTTP ${r.status} ${r.text.slice(0, 300)}`);
  return r.body;
};
const listOf = (body, key) => (Array.isArray(body) ? body : (body?.[key] ?? []));

/* ---------- fake-but-valid Dominican identifiers ---------- */
let sharedCheck = null;
try {
  sharedCheck = createRequire(import.meta.url)("@doctoresrd/shared").cedulaCheckDigitOk ?? null;
} catch {
  /* shared not built: use the local copy of the rule below */
}
function cedulaCheckDigitOk(c) {
  if (sharedCheck) return sharedCheck(c);
  // Módulo 10 (weights 1,2), same rule as @doctoresrd/shared.
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    let n = Number(c[i]) * (i % 2 === 0 ? 1 : 2);
    if (n > 9) n -= 9;
    sum += n;
  }
  return (10 - (sum % 10)) % 10 === Number(c[10]);
}
function mkCedula(seed) {
  let x = seed;
  const rnd = () => (x = (x * 1103515245 + 12345) % 2147483648);
  for (;;) {
    const d = "031" + "99" + String(rnd() % 100000).padStart(5, "0");
    for (let c = 0; c < 10; c++) if (cedulaCheckDigitOk(d + c)) return d + c;
  }
}
const fmtCed = (d) => `${d.slice(0, 3)}-${d.slice(3, 10)}-${d.slice(10)}`;
const birthFromAge = (age, m, d) => {
  const now = new Date();
  const y = now.getUTCFullYear() - age - (now.getUTCMonth() + 1 < m ? 1 : 0);
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};

/* ---------- dates relative to today (DR wall clock = UTC-4) ---------- */
const DAY = 86400000;
const ymd = (t) => new Date(t).toISOString().slice(0, 10);
const daysAgoIso = (n) => new Date(Date.parse(ymd(Date.now() - n * DAY) + "T14:00:00Z")).toISOString();
const isoAt = (day, hh, mm) => `${day}T${String(hh + 4).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00.000Z`;
const addDays = (day, n) => ymd(Date.parse(day + "T12:00:00Z") + n * DAY);
function mondaysFromNow(weeks) {
  const today = ymd(Date.now());
  const dow = (new Date(today + "T12:00:00Z").getUTCDay() + 6) % 7; // 0 = Monday
  const monday = addDays(today, -dow);
  return Array.from({ length: weeks }, (_, i) => addDays(monday, i * 7));
}

/* ---------- accounts ---------- */
async function loginOrRegister(kind, who, registerBody) {
  const loginBody = { email: who.email, password: PW };
  let r = await call(`/auth/${kind}/login`, { json: loginBody });
  if (r.status < 300) return r.body;
  r = await call(`/auth/${kind}/register`, { json: { acceptTerms: true, email: who.email, password: PW, ...registerBody }, ip: nextIp() });
  if (r.status === 409) return ok(await call(`/auth/${kind}/login`, { json: loginBody }), `login ${who.email}`);
  return ok(r, `register ${who.email}`);
}

const state = { doctors: {}, patients: {}, dependents: {}, facilities: {}, ids: {} };

async function seedDoctors(adminToken) {
  const mondays = mondaysFromNow(4);
  const tomorrow = ymd(Date.now() + DAY);
  for (const d of cast.doctors) {
    const D = DOCTOR_DATA[d.k];
    const reg = await loginOrRegister("doctor", d, { name: d.name });
    const T = reg.token;
    const st = (state.doctors[d.k] = { id: reg.doctor.id, token: T });
    ok(
      await call("/doctors/me/profile", {
        token: T,
        json: {
          bio: D.bio,
          gender: d.g,
          specialtyId: d.spec,
          subspecialtyId: d.sub,
          languages: d.langs,
          whatsappNumber: d.wa,
          whatsappPublic: true,
          education: D.edu.map(([institution, title, startYear, endYear]) => ({ institution, title, startYear, endYear })),
          ...(D.web ? { websiteUrl: D.web } : {}),
          ...(D.ig ? { instagramUrl: D.ig } : {}),
        },
      }),
      `profile ${d.k}`
    );
    const me = ok(await call("/doctors/me", { token: T }), `me ${d.k}`);
    if (!me.photoUrl) {
      const r = await call("/doctors/me/photo", { token: T, json: { mimeType: "image/jpeg", dataBase64: asset(`doc-${d.k}.jpg`), filename: "foto.jpg" } });
      if (r.status >= 300) log("photo", d.k, r.status, r.text.slice(0, 120));
    }
    const haveList = listOf(ok(await call("/doctors/me/locations", { token: T }), `locations ${d.k}`), "locations");
    st.locIds = [];
    for (const l of D.locs) {
      const found = haveList.find((x) => x.name === l.name);
      if (found) st.locIds.push(found.id);
      else st.locIds.push(ok(await call("/doctors/me/locations", { token: T, json: l }), `location ${d.k}`).id);
    }
    // weekly availability for the next 4 weeks (never in the past)
    for (const [li, dows] of Object.entries(D.days)) {
      for (const mon of mondays) {
        const starts = [];
        for (const dw of dows) {
          const day = addDays(mon, dw);
          if (day < tomorrow) continue;
          for (let h = 9; h < 12; h++) starts.push(isoAt(day, h, 0), isoAt(day, h, 30));
          for (let h = 15; h < 17; h++) starts.push(isoAt(day, h, 0), isoAt(day, h, 30));
        }
        if (!starts.length) continue;
        const r = await call("/doctors/me/availability", { token: T, method: "PUT", json: { locationId: st.locIds[+li], weekStart: mon, enabledStarts: starts } });
        if (r.status >= 300) log("availability", d.k, mon, r.status, r.text.slice(0, 120));
      }
    }
    // exequátur: submit, then the admin approves (the real verification flow)
    const v = await call("/billing/verification", { token: T, json: { exequaturNumber: d.exq, specialtyId: d.spec } });
    if (v.status >= 300 && v.status !== 409) log("exequátur", d.k, v.status, v.text.slice(0, 120));
    const a = await call("/admin/verifications/" + st.id, { token: adminToken, method: "PATCH", json: { action: "approve" } });
    if (a.status >= 300 && a.status !== 409) log("approve", d.k, a.status, a.text.slice(0, 120));
    log("doctor", d.k, "ok");
  }
}

const INSURANCE = {
  rodriguez: ["senasa", "SeNaSa", "Contributivo", "SEN-4481920"],
  perez: ["humano", "Humano Seguros", "Humano Plus", "HUM-7720318"],
  delacruz: ["universal", "Seguros Universal", "Plan Plata", "UNI-5530127"],
  ramirez: ["senasa", "SeNaSa", "Subsidiado Plus", "SEN-9910562"],
  guzman: ["mapfre", "Mapfre Salud ARS", "Salud Total", "MAP-3320871"],
  vasquez: ["bhd", "ARS BHD Salud", "BHD Salud Plus", "BHD-6641092"],
  fermin: ["palic", "ARS Palic Salud", "Palic Esencial", "PAL-2210984"],
  henriquez: ["universal", "Seguros Universal", "Plan Oro", "UNI-8801452"],
  soriano: ["humano", "Humano Seguros", "Humano Clásico", "HUM-1103377"],
  tavarez: ["senasa", "SeNaSa", "Contributivo", "SEN-6672210"],
};

async function seedPatients() {
  let n = 1;
  for (const p of cast.patients) {
    n++;
    const cedula = mkCedula(1000 + n * 37);
    const birthDate = birthFromAge(p.age, ((n * 3) % 12) + 1, ((n * 5) % 27) + 1);
    const phone = ["809", "829", "849"][n % 3] + "-555-" + String(2000 + n * 13).padStart(4, "0");
    const reg = await loginOrRegister("patient", p, { name: p.name, cedula, phone, birthDate });
    const T = reg.token;
    state.patients[p.k] = { id: reg.patient.id, token: T, cedula, phone, birthDate };
    const me = await call("/patients/me", { token: T });
    if (!me.body?.photoUrl && !me.body?.patient?.photoUrl) await call("/patients/me/photo", { token: T, json: { mimeType: "image/jpeg", dataBase64: asset(`pat-${p.k}.jpg`) } });
    const [id, insurerName, plan, policyNumber] = INSURANCE[p.k];
    const r = await call("/patients/me/insurance", { method: "PUT", token: T, json: { insurances: [{ insurerId: id, insurerName, plan, policyNumber, expiresOn: "2027-12-31", notes: "" }] } });
    if (r.status >= 300) log("insurance", p.k, r.status, r.text.slice(0, 120));
    for (const d of cast.dependents.filter((x) => x.guardian === p.k)) {
      const list = await call("/patients/me/dependents", { token: T });
      const existing = listOf(list.body, "dependents").find((x) => x.name === d.name);
      if (existing) state.dependents[d.k] = { id: existing.id };
      else {
        const c = ok(await call("/patients/me/dependents", { token: T, json: { name: d.name, birthDate: d.birth, photoBase64: asset(`pat-${d.k}.jpg`), photoMimeType: "image/jpeg" } }), `dependent ${d.k}`);
        state.dependents[d.k] = { id: (c.dependent ?? c.patient ?? c).id };
      }
    }
    log("patient", p.k, fmtCed(cedula));
  }
}

async function seedFacilities(adminToken) {
  const F = [
    { k: "pharmacy", kind: "pharmacy", email: "farmacia.santalucia@demo.doctoresrd.com", name: "Farmacia Santa Lucía", address: "Av. Tiradentes 45, Naco", city: "Santo Domingo", phone: "809-555-0301", rnc: "131098765", licenseNumber: "MISPAS-FARM-0457" },
    { k: "lab", kind: "laboratory", email: "laboratorio.cibao@demo.doctoresrd.com", name: "Laboratorio Clínico del Cibao", address: "Calle del Sol 120, Centro", city: "Santiago", phone: "809-555-0302", rnc: "101010012", licenseNumber: "MISPAS-LAB-0233" },
  ];
  for (const f of F) {
    const reg = await loginOrRegister(f.kind, f, { name: f.name, address: f.address, city: f.city, phone: f.phone, rnc: f.rnc, registroMercantil: "RM-" + f.rnc.slice(-5), licenseNumber: f.licenseNumber });
    const T = reg.token;
    const id = reg.facility.id;
    state.facilities[f.k] = { id, token: T, kind: f.kind, email: f.email };
    await call("/facilities/me/photo", { token: T, json: { mimeType: "image/jpeg", dataBase64: asset(`fac-${f.k}.jpg`) } });
    const a = await call(`/admin/facilities/${id}/verification`, { method: "PATCH", token: adminToken, json: { action: "approve", licenseVerifiedUntil: addDays(ymd(Date.now()), 400) } });
    if (a.status >= 300 && a.status !== 409) log("approve facility", f.k, a.status, a.text.slice(0, 120));
    log("facility", f.k, "ok");
  }
}

/* ---------- clinical records ---------- */
const med = (name, concentration, form, dose, frequency, duration, quantity, instructions = "") => ({ name, concentration, form, dose, frequency, duration, quantity, instructions });
const PLAN = {
  perez: { bt: "O+", tags: [["condition", "Hipertensión arterial"], ["medication", "Losartán 50 mg"], ["allergy", "Penicilina"]], steps: [
    ["baez", "note", { title: "Consulta de seguimiento — hipertensión", body: "Paciente masculino de 41 años acude a control. PA 142/90 mmHg, FC 78 lpm. Refiere cefalea ocasional matutina. Se ajusta tratamiento y se solicita perfil lipídico. Dieta baja en sodio y caminata 30 min diarios.", occurredAt: daysAgoIso(52) }],
    ["baez", "prescription", { diagnosis: "Hipertensión arterial esencial", medications: [med("Losartán", "50 mg", "Tableta", "1 tableta", "Cada 24 horas", "30 días", "30 tabletas", "Tomar por la mañana")] }, "rx1"],
    ["baez", "lab_order", { tests: ["Perfil lipídico", "Glicemia en ayunas"], reason: "Control de riesgo cardiovascular en paciente hipertenso", urgency: "routine", fasting: true }, "lo1"]] },
  ramirez: { bt: "A+", tags: [["condition", "Diabetes mellitus tipo 2"], ["condition", "Hipertensión arterial"], ["medication", "Metformina 850 mg"]], steps: [
    ["baez", "note", { title: "Consulta — diabetes tipo 2 e hipertensión", body: "Paciente de 72 años con diabetes tipo 2 de 12 años de evolución. Glicemia capilar 168 mg/dL. Sin síntomas de hipoglicemia. Se refuerza adherencia al tratamiento y cuidado de los pies.", occurredAt: daysAgoIso(59) }],
    ["duarte", "note", { title: "Evaluación endocrinológica", body: "Control metabólico subóptimo. Se solicita HbA1c y función renal. Plan: continuar metformina, evaluar agregar inhibidor DPP-4 según resultados.", occurredAt: daysAgoIso(43) }],
    ["duarte", "prescription", { diagnosis: "Diabetes mellitus tipo 2", medications: [med("Metformina", "850 mg", "Tableta", "1 tableta", "Cada 12 horas", "60 días", "120 tabletas", "Tomar con las comidas"), med("Atorvastatina", "20 mg", "Tableta", "1 tableta", "Cada noche", "60 días", "60 tabletas")] }, "rx2"],
    ["duarte", "lab_order", { tests: ["Hemoglobina glicosilada (HbA1c)", "Creatinina", "Glicemia en ayunas"], reason: "Control de diabetes mellitus tipo 2", urgency: "routine", fasting: true }, "lo2"]] },
  delacruz: { bt: "B+", tags: [["condition", "Hipotiroidismo"], ["medication", "Levotiroxina 75 mcg"]], steps: [
    ["duarte", "note", { title: "Consulta — hipotiroidismo", body: "Paciente femenina de 67 años en tratamiento con levotiroxina. Refiere fatiga leve. TSH previa 5.8. Se ajusta dosis y se solicita perfil tiroideo de control en 8 semanas.", occurredAt: daysAgoIso(44) }],
    ["duarte", "prescription", { diagnosis: "Hipotiroidismo primario", medications: [med("Levotiroxina", "75 mcg", "Tableta", "1 tableta", "Cada 24 horas en ayunas", "90 días", "90 tabletas", "Tomar 30 minutos antes del desayuno")] }, "rx3"]] },
  tavarez: { bt: "O-", tags: [["condition", "Cardiopatía isquémica"], ["medication", "Aspirina 81 mg"], ["allergy", "Sulfas"]], steps: [
    ["pena", "note", { title: "Consulta cardiológica de control", body: "Paciente de 63 años con antecedente de angina estable. ECG en ritmo sinusal, sin cambios isquémicos agudos. PA 128/80. Se continúa tratamiento antiisquémico y se solicita perfil lipídico.", occurredAt: daysAgoIso(39) }],
    ["pena", "prescription", { diagnosis: "Cardiopatía isquémica crónica", medications: [med("Aspirina", "81 mg", "Tableta", "1 tableta", "Cada 24 horas", "90 días", "90 tabletas"), med("Atorvastatina", "40 mg", "Tableta", "1 tableta", "Cada noche", "90 días", "90 tabletas"), med("Metoprolol", "50 mg", "Tableta", "1 tableta", "Cada 12 horas", "90 días", "180 tabletas")] }, "rx4"],
    ["pena", "lab_order", { tests: ["Perfil lipídico", "Hemograma completo"], reason: "Control cardiovascular", urgency: "routine", fasting: true }, "lo4"]] },
  vasquez: { bt: "A-", tags: [["condition", "Dislipidemia"]], steps: [
    ["pena", "note", { title: "Evaluación por dolor torácico atípico", body: "Paciente de 49 años con dolor torácico punzante de 2 días, sin irradiación. ECG normal. Se solicita hemograma y se indica prueba de esfuerzo ambulatoria.", occurredAt: daysAgoIso(36) }],
    ["pena", "lab_order", { tests: ["Hemograma completo", "Perfil lipídico"], reason: "Dolor torácico atípico, descartar causa metabólica", urgency: "routine", fasting: true }, "lo5"]] },
  rodriguez: { bt: "O+", tags: [["allergy", "Polen"], ["medication", "Ácido fólico 5 mg"]], steps: [
    ["reyes", "note", { title: "Control ginecológico anual", body: "Paciente de 34 años. Examen de mamas y pélvico normales. Se realiza Papanicolaou. Planificación familiar: usa método de barrera. Se indica ácido fólico preconcepcional.", occurredAt: daysAgoIso(42) }],
    ["reyes", "prescription", { diagnosis: "Control preconcepcional", medications: [med("Ácido fólico", "5 mg", "Tableta", "1 tableta", "Cada 24 horas", "90 días", "90 tabletas")] }, "rx6"],
    ["cabrera", "dental_note", { procedure: "obturacion", teeth: [{ tooth: "36", surfaces: ["O", "D"] }], diagnosis: "Caries clase II en diente 36", plan: "Obturación con resina compuesta; control en 6 meses.", nextVisit: addDays(ymd(Date.now()), 150), occurredAt: daysAgoIso(35) }, "dn1"],
    ["cabrera", "dental_images", { imageKind: "panoramica", teeth: [], attachments: [{ fileName: "panoramica.jpg", dataBase64: "@xray-pano-c.jpg" }], occurredAt: daysAgoIso(35) }],
    ["cabrera", "dental_images", { imageKind: "periapical", teeth: [{ tooth: "36" }], attachments: [{ fileName: "periapical-36.jpg", dataBase64: "@xray-peri-c.jpg" }], occurredAt: daysAgoIso(35) }]] },
  guzman: { bt: "B+", tags: [["condition", "Acné vulgar"], ["allergy", "Níquel"]], steps: [
    ["santana", "note", { title: "Consulta dermatológica — acné", body: "Paciente de 26 años con acné inflamatorio leve a moderado en rostro. Se inicia tratamiento tópico y se educa sobre fotoprotección y rutina de limpieza.", occurredAt: daysAgoIso(38) }],
    ["santana", "prescription", { diagnosis: "Acné vulgar", medications: [med("Adapaleno gel", "0.1 %", "Gel tópico", "Capa fina", "Cada noche", "60 días", "1 tubo de 30 g", "Evitar exposición solar"), med("Clindamicina gel", "1 %", "Gel tópico", "Capa fina", "Cada mañana", "60 días", "1 tubo de 30 g")] }, "rx7"]] },
  fermin: { bt: "AB+", tags: [["condition", "Lesión de rodilla"]], steps: [
    ["estevez", "note", { title: "Dolor de rodilla derecha tras actividad deportiva", body: "Paciente de 29 años refiere dolor en rodilla derecha tras jugar béisbol. Sin bloqueo articular. Maniobras de ligamentos negativas. Se indica reposo relativo, antiinflamatorio y fisioterapia.", occurredAt: daysAgoIso(34) }],
    ["estevez", "prescription", { diagnosis: "Esguince de rodilla grado I", medications: [med("Naproxeno", "500 mg", "Tableta", "1 tableta", "Cada 12 horas", "7 días", "14 tabletas", "Tomar con alimentos")] }, "rx8"]] },
  henriquez: { bt: "O+", tags: [["condition", "Hiperplasia prostática benigna"]], steps: [
    ["frias", "note", { title: "Consulta urológica", body: "Paciente de 58 años con síntomas urinarios obstructivos leves. Tacto rectal: próstata grado II, sin nódulos. Se solicita PSA y ecografía.", occurredAt: daysAgoIso(37) }]] },
  soriano: { bt: "A+", tags: [["condition", "Miopía"]], steps: [
    ["concepcion", "note", { title: "Examen de la vista", body: "Paciente de 31 años con disminución de agudeza visual lejana. Refracción: OD -1.75, OI -2.00. Fondo de ojo normal. Se prescribe corrección óptica.", occurredAt: daysAgoIso(32) }]] },
};

const entriesOf = (rec) => (Array.isArray(rec) ? rec : (rec?.entries ?? rec?.record?.entries ?? []));
/** How many entries of each (type, author) already exist: a step is skipped when its ordinal is covered. */
const tally = (entries) => {
  const m = new Map();
  for (const e of entries) m.set(`${e.type}|${e.authorId}`, (m.get(`${e.type}|${e.authorId}`) ?? 0) + 1);
  return m;
};
async function recordsAs(token, patientId) {
  const r = await call(`/patients/${patientId}/record`, { token });
  return r.status < 300 ? entriesOf(r.body) : [];
}
const resolveAssets = (v) => JSON.parse(JSON.stringify(v), (_k, x) => (typeof x === "string" && x.startsWith("@") ? asset(x.slice(1)) : x));
const docToken = (k) => state.doctors[k].token;

async function seedRecords() {
  for (const [pk, plan] of Object.entries(PLAN)) {
    const ps = state.patients[pk];
    let tagged = false;
    const ordinals = new Map();
    for (const [dk, type, body, tag] of plan.steps) {
      const T = docToken(dk);
      const lk = await call("/patients/lookup", { token: T, json: { cedula: ps.cedula } });
      if (lk.status >= 300) {
        log("lookup", pk, dk, lk.status, lk.text.slice(0, 120));
        continue;
      }
      if (!tagged) {
        tagged = true;
        await call(`/patients/${ps.id}/bio`, { method: "PATCH", token: T, json: { bloodType: plan.bt } });
        for (const [category, t] of plan.tags) await call(`/patients/${ps.id}/tags`, { token: T, json: { category, tag: t } });
      }
      const entries = await recordsAs(T, ps.id);
      const key = `${type}|${state.doctors[dk].id}`;
      const ordinal = (ordinals.get(key) ?? 0) + 1;
      ordinals.set(key, ordinal);
      if ((tally(entries).get(key) ?? 0) >= ordinal) {
        if (tag) state.ids[tag] = entries.filter((x) => x.type === type && x.authorId === state.doctors[dk].id)[ordinal - 1]?.id;
        continue;
      }
      const r = await call(`/patients/${ps.id}/records`, { token: T, json: { type, ...resolveAssets(body) } });
      if (r.status >= 300) {
        log("record", pk, dk, type, r.status, r.text.slice(0, 200));
        continue;
      }
      if (tag) state.ids[tag] = (r.body.entry ?? r.body).id;
      log("record", pk, type);
    }
  }
}

async function seedDependentRecords() {
  const dep = async (dk, guardian, depk, steps) => {
    const T = docToken(dk);
    const g = state.patients[guardian];
    await call("/patients/lookup", { token: T, json: { cedula: g.cedula } });
    const l = await call("/patients/lookup", { token: T, json: { dependentId: state.dependents[depk].id } });
    if (l.status >= 300) return log("dependent lookup", depk, l.status, l.text.slice(0, 120));
    const id = state.dependents[depk].id;
    const have = tally(await recordsAs(T, id));
    const ordinals = new Map();
    for (const [type, b] of steps) {
      const key = `${type}|${state.doctors[dk].id}`;
      const ordinal = (ordinals.get(key) ?? 0) + 1;
      ordinals.set(key, ordinal);
      if ((have.get(key) ?? 0) >= ordinal) continue;
      const x = await call(`/patients/${id}/records`, { token: T, json: { type, ...b } });
      if (x.status >= 300) log("dependent record", depk, type, x.status, x.text.slice(0, 160));
    }
  };
  await dep("cabrera", "rodriguez", "kevin", [["dental_note", { procedure: "ortodoncia", teeth: [], diagnosis: "Maloclusión clase II con apiñamiento leve", plan: "Instalación de brackets metálicos y controles mensuales de ajuste.", nextVisit: addDays(ymd(Date.now()), 20), occurredAt: daysAgoIso(30) }]]);
  await dep("nunez", "perez", "sofia", [
    ["note", { title: "Control de niño sano — 9 años", body: "Niña de 9 años, peso 29 kg (P50), talla 133 cm (P55). Desarrollo adecuado para la edad, buen rendimiento escolar. Examen físico normal. Se recomienda dieta balanceada y actividad física diaria.", occurredAt: daysAgoIso(41) }],
    ["vaccination", { title: "Vacuna influenza estacional", doseLabel: "Dosis anual", lot: "FLU-DEMO-0412", occurredAt: daysAgoIso(41) }],
  ]);
}

async function seedFulfillment() {
  const LT = state.facilities.lab.token;
  const PT = state.facilities.pharmacy.token;
  const LAB = [["perez", "lo1", "Perfil lipídico"], ["ramirez", "lo2", "Glicemia, HbA1c y creatinina"], ["tavarez", "lo4", "Perfil lipídico y hemograma"]];
  for (const [pk, tag, title] of LAB) {
    const p = state.patients[pk];
    if (!state.ids[tag]) continue;
    const lk = await call("/patients/lookup", { token: LT, json: { cedula: p.cedula } });
    if (lk.status >= 300) {
      log("lab lookup", pk, lk.status, lk.text.slice(0, 120));
      continue;
    }
    // Labs no longer upload files: processing an order leaves a link to the lab's own results portal.
    const f = await call(`/records/${state.ids[tag]}/fulfill`, { token: LT, json: { resultsUrl: "https://example.com/laboratorio-cibao/resultados", accessCode: `DEMO-${tag.toUpperCase()}`, note: `${title}: resultados disponibles en el portal del laboratorio.` } });
    if (f.status >= 300 && f.status !== 409) log("lab fulfill", tag, f.status, f.text.slice(0, 120));
  }
  for (const [pk, tag] of [["perez", "rx1"], ["ramirez", "rx2"], ["tavarez", "rx4"], ["guzman", "rx7"]]) {
    const p = state.patients[pk];
    if (!state.ids[tag]) continue;
    const lk = await call("/patients/lookup", { token: PT, json: { cedula: p.cedula } });
    if (lk.status >= 300) {
      log("pharmacy lookup", pk, lk.status, lk.text.slice(0, 120));
      continue;
    }
    const r = await call(`/records/${state.ids[tag]}/fulfill`, { token: PT, json: {} });
    if (r.status >= 300 && r.status !== 409) log("dispense", tag, r.status, r.text.slice(0, 120));
  }
}

/* ---------- appointments and reviews ---------- */
async function seedBookings() {
  const B = [["perez", "baez", 2], ["ramirez", "duarte", 5], ["tavarez", "pena", 3], ["rodriguez", "reyes", 8], ["guzman", "santana", 4], ["fermin", "estevez", 6], ["delacruz", "duarte", 9], ["soriano", "concepcion", 3]];
  for (const [pk, dk, n] of B) {
    const p = cast.patients.find((x) => x.k === pk);
    const ps = state.patients[pk];
    const mine = await call("/patients/me/bookings", { token: ps.token });
    const list = Array.isArray(mine.body) ? mine.body : [...(mine.body?.upcoming ?? []), ...(mine.body?.past ?? [])];
    if (list.some((b) => (b.doctorId ?? b.doctor?.id) === state.doctors[dk].id && b.status !== "cancelled")) continue;
    const slots = ok(await call(`/doctors/${state.doctors[dk].id}/slots`), "slots").filter((s) => (s.status ? s.status === "open" : !s.booked));
    const s = slots[n];
    if (!s) {
      log("no slot for", dk);
      continue;
    }
    const r = await call("/bookings", { token: ps.token, json: { doctorId: state.doctors[dk].id, slotId: s.id, patientName: p.name, phone: ps.phone, email: p.email, cedula: ps.cedula }, ip: nextIp() });
    if (r.status >= 300) log("booking", pk, dk, r.status, r.text.slice(0, 160));
  }
}

async function seedReviews() {
  for (const rv of reviewsPlan) {
    const ps = state.patients[rv.p];
    const dId = state.doctors[rv.d].id;
    const pub = await call(`/doctors/${dId}/reviews`);
    if (listOf(pub.body, "reviews").some((x) => x.comment === rv.comment)) continue;
    const pend = await call("/doctors/me/reviews/pending", { token: state.doctors[rv.d].token });
    let mine = listOf(pend.body, "reviews").find((x) => x.comment === rv.comment);
    if (!mine) {
      const r = await call("/reviews", { token: ps.token, json: { doctorId: dId, comment: rv.comment, tags: rv.tags }, ip: nextIp() });
      if (r.status >= 300) {
        log("review", rv.p, rv.d, r.status, r.text.slice(0, 160));
        continue;
      }
      mine = r.body.review ?? r.body;
    }
    // 11 of 14 are accepted, the last 3 stay pending (a doctor's inbox with something in it)
    if (rv.keepPending) continue;
    const a = await call(`/doctors/me/reviews/${mine.id}/accept`, { token: state.doctors[rv.d].token, json: {} });
    if (a.status >= 300 && a.status !== 409) log("accept review", rv.d, a.status, a.text.slice(0, 160));
  }
}

/* ---------- logins file ---------- */
function writeLogins() {
  if (!LOGINS_FILE) return;
  const L = ["# DoctoresRD DEMO — logins (fake data; demo.doctoresrd.com)", "", `All accounts share one password (below). Web: https://demo.doctoresrd.com — API: ${API}`, "", `Password: ${PW}`, "", `Admin: https://demo.doctoresrd.com/admin — username \`${ADMIN_USER}\`, password: ${ADMIN_PASS}`, "", "## Doctors"];
  for (const d of cast.doctors) L.push(`- ${d.name} (${d.specName}): ${d.email}`);
  L.push("", "## Patients");
  for (const p of cast.patients) L.push(`- ${p.name}: ${p.email} — cédula ${fmtCed(state.patients[p.k].cedula)}`);
  L.push("", "## Dependents (no login)", ...cast.dependents.map((d) => `- ${d.name} — guardian: ${cast.patients.find((x) => x.k === d.guardian).name}`));
  L.push("", "## Pharmacy / Laboratory");
  for (const f of Object.values(state.facilities)) L.push(`- ${f.kind}: ${f.email}`);
  writeFileSync(LOGINS_FILE, L.join("\n") + "\n", { mode: 0o600 });
  chmodSync(LOGINS_FILE, 0o600);
  log("logins written to", LOGINS_FILE, "(chmod 600)");
}

/* ---------- main ---------- */
const health = await call("/health");
if (health.status !== 200 || health.body?.demoMode !== true) die("GET /health does not report demoMode:true — refusing to seed a non-demo API");
if (health.body?.freeMode !== true) die("demo API is not in FREE_MODE — refusing");
const adminToken = ok(await call("/auth/admin/login", { json: { username: ADMIN_USER, password: ADMIN_PASS } }), "admin login").token;
await seedDoctors(adminToken);
await seedPatients();
await seedFacilities(adminToken);
await seedRecords();
await seedDependentRecords();
await seedFulfillment();
await seedBookings();
await seedReviews();
writeLogins();
log("done");
