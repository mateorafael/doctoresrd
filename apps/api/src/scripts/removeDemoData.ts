/**
 * CLI: removes the seeded demo doctors and admin from a production database.
 */
import "dotenv/config";
/**
 * Remove demo data from a database (Step 16 cleanup before cutover).
 *
 *   node apps/api/dist/scripts/removeDemoData.js           # dry run: lists what it would delete
 *   node apps/api/dist/scripts/removeDemoData.js --apply   # deletes
 *
 * Deletes: the demo doctors (ids doc-1…doc-7 / seed-doc-*, or the demo
 * @example.com e-mails) with everything that cascades from them (consultorios,
 * hours, slots, bookings, reviews, blocks, media), and the old seeded admin row
 * admin@doctoresrd.com (admin login is env-based). Real doctors are never touched.
 */
import { PrismaClient } from "@prisma/client";

/** Emails of the seeded demo doctors. */
export const DEMO_DOCTOR_EMAILS = [
  "maria.fernandez@example.com",
  "luis.cabrera@example.com",
  "ana.rodriguez@example.com",
  "carlos.perez@example.com",
  "sofia.mendez@example.com",
  "elena.vargas@example.com",
  "andres.batista@example.com",
];
/** Ids of the seeded demo doctors. */
export const DEMO_DOCTOR_IDS = ["doc-1", "doc-2", "doc-3", "doc-4", "doc-5", "doc-6", "doc-7", "seed-doc-1", "seed-doc-2"];
/** Email of the seeded demo admin. */
export const DEMO_ADMIN_EMAILS = ["admin@doctoresrd.com"];

/** Deletes the demo records. */
async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const prisma = new PrismaClient();
  try {
    const doctors = await prisma.doctor.findMany({
      where: { OR: [{ id: { in: DEMO_DOCTOR_IDS } }, { email: { in: DEMO_DOCTOR_EMAILS } }] },
      select: { id: true, email: true, name: true },
    });
    const admins = await prisma.adminUser.findMany({
      where: { email: { in: DEMO_ADMIN_EMAILS } },
      select: { id: true, email: true },
    });
    console.log(JSON.stringify({ mode: apply ? "apply" : "dry-run", doctors, admins }, null, 2));
    if (!apply) {
      console.log("Dry run: nothing deleted. Re-run with --apply to delete.");
      return;
    }
    const ids = doctors.map((d) => d.id);
    const res = await prisma.$transaction([
      prisma.paymentEvent.updateMany({ where: { doctorId: { in: ids } }, data: { doctorId: null } }),
      prisma.doctor.deleteMany({ where: { id: { in: ids } } }),
      prisma.adminUser.deleteMany({ where: { email: { in: DEMO_ADMIN_EMAILS } } }),
    ]);
    console.log(JSON.stringify({ deletedDoctors: res[1].count, deletedAdmins: res[2].count }));
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
