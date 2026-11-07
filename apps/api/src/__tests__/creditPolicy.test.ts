import assert from "node:assert/strict";
import { it } from "node:test";
import { creditNote, reissue } from "../facturacion/fiscal/service";
import { ledgerFor } from "../facturacion/payments";
import { FactError } from "../facturacion/context";

function fixture(notes: Array<{ id: string; status: string; amountCents: number }> = []) {
  const rows: any[] = [{ id: "original", entityId: "entity", encounterId: "encounter", kind: "factura", status: "aceptado", recipient: "paciente", amountCents: 1000 },
    ...notes.map((n) => ({ ...n, kind: "nota_credito", referencesId: "original", entityId: "entity", encounterId: "encounter", recipient: "paciente" }))];
  let held = false, queue = Promise.resolve();
  const match = (r: any, w: any) => Object.entries(w).every(([key, v]: [string, any]) => v?.notIn ? !v.notIn.includes(r[key]) : r[key] === v);
  const db: any = {
    $transaction: (fn: (tx: any) => Promise<any>) => {
      const run = queue.then(async () => { held = false; try { return await fn(db); } finally { held = false; } });
      queue = run.catch(() => undefined); return run;
    },
    $queryRaw: async (sql: TemplateStringsArray) => { assert.match(sql.join("?"), /fact_fiscal_docs.*FOR UPDATE/); held = true; return []; },
    factFiscalDoc: {
      findFirst: async ({ where }: any) => rows.find((r) => match(r, where)) ?? null,
      findMany: async ({ where }: any) => rows.filter((r) => match(r, where)),
      aggregate: async ({ where }: any) => { assert.ok(held, "cap checks require the original row lock"); return { _sum: { amountCents: rows.filter((r) => match(r, where)).reduce((s, r) => s + r.amountCents, 0) } }; },
      create: async ({ data }: any) => { assert.ok(held); const row = { id: `note-${rows.length}`, status: "pendiente_envio", ...data }; rows.push(row); return row; },
    },
    factBillingEntity: { findUnique: async () => ({ settings: { ecfTipoNotaCredito: "34" } }) },
    factEncounter: { findUnique: async () => ({ status: "confirmado", arsSentAt: null }) },
    factCharge: { findMany: async () => [{ cubreArsCents: 0, pacientePagaCents: 1000 }] },
    factPayment: { findMany: async () => [] }, factGlosa: { findMany: async () => [] },
  };
  return { db, rows };
}

it("rejected and voided notes release both the credit cap and the receivable adjustment", async () => {
  const f = fixture([{ id: "rejected", status: "rechazado", amountCents: 700 }, { id: "void", status: "anulado", amountCents: 800 },
    { id: "pending", status: "pendiente_envio", amountCents: 200 }, { id: "accepted", status: "aceptado", amountCents: 100 }]);
  assert.equal((await ledgerFor(f.db, "encounter")).charges.paciente, 700);
  await creditNote(f.db, "entity", "original", 400, "Corrección", "doctor");
  assert.equal((await ledgerFor(f.db, "encounter")).charges.paciente, 300);
  await assert.rejects(creditNote(f.db, "entity", "original", 301, "Corrección", "doctor"), (e: FactError) => e.code === "EXCEDE_COMPROBANTE");
  await assert.rejects(reissue(f.db, "entity", "rejected", {}, "doctor"), (e: FactError) => e.code === "EXCEDE_COMPROBANTE");
});
it("reissuing a rejected note reserves the freed amount exactly once", async () => {
  const f = fixture([{ id: "rejected", status: "rechazado", amountCents: 700 }, { id: "sent", status: "enviado", amountCents: 300 }]);
  await reissue(f.db, "entity", "rejected", {}, "doctor");
  assert.equal((await ledgerFor(f.db, "encounter")).charges.paciente, 0);
  await assert.rejects(reissue(f.db, "entity", "rejected", {}, "doctor"), (e: FactError) => e.code === "YA_REEMITIDO");
});
it("concurrent credit requests serialize the cap check with insertion", async () => {
  const f = fixture();
  const results = await Promise.allSettled([creditNote(f.db, "entity", "original", 600, "Corrección A", "doctor"), creditNote(f.db, "entity", "original", 600, "Corrección B", "doctor")]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(f.rows.filter((r) => r.kind === "nota_credito").length, 1);
  assert.equal((await ledgerFor(f.db, "encounter")).charges.paciente, 400);
});
