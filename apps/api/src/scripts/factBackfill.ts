/**
 * npm run fact:backfill [-- YYYY-MM-DD]
 * Projects clinical entries into fact_encounters for every active billing entity, from
 * the cutoff (arg, else FACT_BACKFILL_FROM, else 2026-01-01). Idempotent. Prints counts only.
 */
import "dotenv/config";
import { billingBackfillFrom } from "../config/features";
import { factDb } from "../facturacion/db";
import { projectEntity } from "../facturacion/projection";

/** CLI: projects past EMR consultations into Facturación encounters. */
async function main(): Promise<void> {
  const from = billingBackfillFrom({ FACT_BACKFILL_FROM: process.argv[2] ?? process.env.FACT_BACKFILL_FROM } as NodeJS.ProcessEnv);
  for (const e of await factDb().factBillingEntity.findMany({ where: { active: true } })) {
    const r = await projectEntity(e, { from, backfilled: true });
    console.log(`${e.chainKey}: ${r.created} encuentros creados, ${r.skipped} ya existían`);
  }
}
main().then(() => process.exit(0), (e) => (console.error(String((e as Error).message)), process.exit(1)));
