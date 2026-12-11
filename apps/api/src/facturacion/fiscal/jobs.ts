/**
 * Scheduled fiscal work: retries pending e-CF submissions and sends queued receipt emails.
 */
import { factDb } from "../db";
import { moduleLogger } from "../../observability/logger";
const logger = moduleLogger("facturacion-fiscal");
import { backfillDocs, sweepFiscal } from "./service";
import { sweepMails } from "./delivery";

let lastBackfill = 0;
/** One scheduler tick of the fiscal jobs. */
export async function fiscalTick(now = new Date()): Promise<void> {
  try {
    if (now.getTime() - lastBackfill > 600_000) {
      lastBackfill = now.getTime();
      for (const e of await factDb().factBillingEntity.findMany({ where: { active: true }, select: { id: true } })) await backfillDocs(factDb(), e.id);
    }
    await sweepFiscal(factDb(), now);
    await sweepMails(factDb(), now);
  } catch (err) {
    logger.error({ err: (err as Error)?.message }, "facturacion fiscal tick failed"); // sin PII
  }
}
