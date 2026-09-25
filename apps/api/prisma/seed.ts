import "dotenv/config";
/**
 * Seed specialties + a couple of fake doctors (and one admin).
 * Requires DATABASE_URL. Does not run automatically on migrate deploy.
 *
 *   npm run db:seed
 */
import { PrismaClient, Gender } from "@prisma/client";
import { SPECIALTY_CATALOG } from "@doctoresrd/shared";
import { createHash } from "crypto";

const prisma = new PrismaClient();

/** Demo-only hash for DB seed — runtime API auth uses bcrypt (Step 12). */
function demoHash(password: string): string {
  return createHash("sha256").update(`doctoresrd-demo:${password}`).digest("hex");
}

async function upsertSpecialty(
  id: string,
  name: string,
  nameEs: string,
  subs: { id: string; name: string; nameEs: string }[]
) {
  const specialty = await prisma.specialty.upsert({
    where: { id },
    update: { name, nameEs },
    create: { id, name, nameEs },
  });
  for (const sub of subs) {
    await prisma.subspecialty.upsert({
      where: { id: sub.id },
      update: { name: sub.name, nameEs: sub.nameEs, specialtyId: specialty.id },
      create: {
        id: sub.id,
        specialtyId: specialty.id,
        name: sub.name,
        nameEs: sub.nameEs,
      },
    });
  }
  return specialty;
}

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required for seeding");
  }

  console.log("Seeding specialties…");

  for (const s of SPECIALTY_CATALOG) {
    await upsertSpecialty(
      s.id,
      s.name,
      s.nameEs,
      s.subspecialties.map((sub) => ({
        id: sub.id,
        name: sub.name,
        nameEs: sub.nameEs,
      }))
    );
  }

  const cardiology = await prisma.specialty.findUniqueOrThrow({
    where: { id: "spec-cardiology" },
  });
  const dermatology = await prisma.specialty.findUniqueOrThrow({
    where: { id: "spec-dermatology" },
  });

  console.log("Seeding doctors…");

  const maria = await prisma.doctor.upsert({
    where: { email: "maria.fernandez@example.com" },
    update: {
      name: "Dra. María Fernández",
      specialtyId: cardiology.id,
      subspecialtyId: "sub-interventional",
      photoUrl: "https://i.pravatar.cc/300?u=doctoresrd-doc-1",
      websiteUrl: "https://www.clinicaldelcorazon.do",
      publicationsUrl: "https://pubmed.ncbi.nlm.nih.gov/?term=Maria+Fernandez+cardiology",
      boostEnabled: true,
      active: true,
      // Item 20: demo doctors have an active plan so the public site shows them.
      subscriptionStatus: "active",
      planInterval: "yearly",
    },
    create: {
      id: "seed-doc-1",
      email: "maria.fernandez@example.com",
      passwordHash: demoHash("password123"),
      name: "Dra. María Fernández",
      gender: Gender.female,
      photoUrl: "https://i.pravatar.cc/300?u=doctoresrd-doc-1",
      websiteUrl: "https://www.clinicaldelcorazon.do",
      publicationsUrl: "https://pubmed.ncbi.nlm.nih.gov/?term=Maria+Fernandez+cardiology",
      bio: "Cardióloga intervencionista con 15 años de experiencia en Santo Domingo.",
      education: [
        { institution: "Universidad Autónoma de Santo Domingo (UASD)", title: "Doctora en Medicina", startYear: 2000, endYear: 2006 },
        { institution: "Hospital Mount Sinai, Nueva York", title: "Fellowship en Cardiología intervencionista", startYear: 2008, endYear: 2011 },
      ],
      specialtyId: cardiology.id,
      subspecialtyId: "sub-interventional",
      languages: ["es", "en"],
      active: true,
      // Item 20: demo doctors have an active plan so the public site shows them.
      subscriptionStatus: "active",
      planInterval: "yearly",
      boostEnabled: true,
      boostExpiresAt: new Date("2026-12-31T23:59:59.000Z"),
      locations: {
        create: [
          {
            id: "seed-loc-1",
            name: "Clínica del Corazón",
            address: "Av. Winston Churchill 1099",
            city: "Santo Domingo",
            lat: 18.4725,
            lng: -69.9392,
            phone: "+1-809-555-0101",
            weeklyHours: {
              create: [
                { weekday: 1, openTime: "09:00", closeTime: "17:00" },
                { weekday: 2, openTime: "09:00", closeTime: "17:00" },
                { weekday: 3, openTime: "09:00", closeTime: "17:00" },
                { weekday: 4, openTime: "09:00", closeTime: "17:00" },
                { weekday: 5, openTime: "09:00", closeTime: "13:00" },
              ],
            },
          },
          {
            id: "seed-loc-2",
            name: "Centro Médico Piantini",
            address: "Calle Piantini 45",
            city: "Santo Domingo",
            lat: 18.4665,
            lng: -69.9435,
            phone: "+1-809-555-0102",
            weeklyHours: {
              create: [
                { weekday: 2, openTime: "14:00", closeTime: "19:00" },
                { weekday: 4, openTime: "14:00", closeTime: "19:00" },
              ],
            },
          },
        ],
      },
    },
  });

  const luis = await prisma.doctor.upsert({
    where: { email: "luis.cabrera@example.com" },
    update: {
      name: "Dr. Luis Cabrera",
      specialtyId: dermatology.id,
      subspecialtyId: "sub-cosmetic-derm",
      photoUrl: "https://i.pravatar.cc/300?u=doctoresrd-doc-2",
      websiteUrl: "https://dermabeautysantiago.do",
      instagramUrl: "https://www.instagram.com/drluiscabrera",
      languages: ["es", "ht"],
      boostEnabled: true,
      active: true,
      // Item 20: demo doctors have an active plan so the public site shows them.
      subscriptionStatus: "active",
      planInterval: "monthly",
    },
    create: {
      id: "seed-doc-2",
      email: "luis.cabrera@example.com",
      passwordHash: demoHash("password123"),
      name: "Dr. Luis Cabrera",
      gender: Gender.male,
      photoUrl: "https://i.pravatar.cc/300?u=doctoresrd-doc-2",
      websiteUrl: "https://dermabeautysantiago.do",
      instagramUrl: "https://www.instagram.com/drluiscabrera",
      bio: "Especialista en dermatología clínica y cosmética.",
      education: [
        { institution: "Pontificia Universidad Católica Madre y Maestra (PUCMM)", title: "Doctor en Medicina" },
        { institution: "Hospital Regional Universitario José María Cabral y Báez", title: "Residencia en Dermatología" },
      ],
      specialtyId: dermatology.id,
      subspecialtyId: "sub-cosmetic-derm",
      languages: ["es", "ht"],
      active: true,
      // Item 20: demo doctors have an active plan so the public site shows them.
      subscriptionStatus: "active",
      planInterval: "monthly",
      boostEnabled: true,
      boostExpiresAt: new Date("2026-11-30T23:59:59.000Z"),
      locations: {
        create: [
          {
            id: "seed-loc-3",
            name: "Derma Beauty Santiago",
            address: "Calle del Sol 220",
            city: "Santiago",
            lat: 19.4517,
            lng: -70.697,
            phone: "+1-809-555-0201",
            weeklyHours: {
              create: [
                { weekday: 1, openTime: "10:00", closeTime: "18:00" },
                { weekday: 3, openTime: "10:00", closeTime: "18:00" },
                { weekday: 5, openTime: "10:00", closeTime: "16:00" },
              ],
            },
          },
        ],
      },
    },
  });

  await prisma.adminUser.upsert({
    where: { email: "admin@doctoresrd.com" },
    update: {},
    create: {
      email: "admin@doctoresrd.com",
      passwordHash: demoHash("admin123"),
    },
  });

  console.log("Seed complete:", {
    specialties: await prisma.specialty.count(),
    doctors: await prisma.doctor.count(),
    locations: await prisma.practiceLocation.count(),
    admins: await prisma.adminUser.count(),
    sampleDoctorIds: [maria.id, luis.id],
  });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
