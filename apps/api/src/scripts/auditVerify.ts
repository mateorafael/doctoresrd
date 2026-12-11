/**
 * npm run audit:verify [-- <chainKey>]
 * Walks every audit_events hash chain (or one) and reports tampering. Exit 1 if any.
 * Read-only; prints only chain keys, seq numbers and reasons (no event content).
 */
import "dotenv/config";
import { verifyAudit } from "../auxiliares/audit";

/** CLI: verifies the audit-log hash chain. */
async function main(): Promise<void> {
  const results = await verifyAudit(process.argv[2]);
  let bad = 0;
  for (const r of results) {
    if (r.ok) console.log(`OK   ${r.chainKey} (${r.events} eventos)`);
    else {
      bad++;
      console.log(`FAIL ${r.chainKey} (${r.events} eventos): ${r.problems.map((p) => `seq ${p.seq} ${p.reason}`).join("; ")}`);
    }
  }
  console.log(bad ? `ALTERADA: ${bad} cadena(s) con problemas.` : `Íntegra: ${results.length} cadena(s) verificadas.`);
  process.exit(bad ? 1 : 0);
}
main().catch((e) => {
  console.error("audit:verify error:", (e as Error).message);
  process.exit(2);
});
