/**
 * `npm run db:seed` / `prisma db seed` entry point. The seed lives in
 * src/scripts/seed.ts so the production build ships it as dist/scripts/seed.js.
 *   SEED_DEMO=true  → also writes the demo doctors (never in production).
 */
import "../src/scripts/seed";
