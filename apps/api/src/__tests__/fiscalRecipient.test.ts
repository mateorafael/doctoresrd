import assert from "node:assert/strict";
import { it } from "node:test";
import { getPatient } from "../data/accountStore";
import { processMail } from "../facturacion/fiscal/delivery";
import { resetMailHttpClient, setMailHttpClient } from "../services/mail";

it("fiscal mail uses only the issuance snapshot, never a later profile address", async () => {
  const patient = getPatient("pat-1")!;
  const email = patient.email, key = process.env.RESEND_API_KEY, from = process.env.MAIL_FROM;
  const sent: any[] = [], writes: any[] = [];
  const doc: any = { id: "doc", entityId: "entity", encounterId: "encounter", recipient: "paciente", status: "aceptado", kind: "factura", buyerEmail: "issuance@example.com", ecfType: "32", encf: "E320000000001", amountCents: 100, itbisCents: 0 };
  const db: any = {
    factFiscalMail: { updateMany: async () => ({ count: 1 }), findUniqueOrThrow: async () => ({ id: "mail", docId: "doc", entityId: "entity", attempts: 0, doc }), update: async ({ data }: any) => { writes.push(data); } },
    factFiscalDoc: { findFirst: async () => doc }, factBillingEntity: { findUniqueOrThrow: async () => ({ name: "Prueba", rnc: "131123456" }) },
    factCharge: { findMany: async () => [] }, factEncounter: { findUniqueOrThrow: async () => { throw new Error("must not look up a mutable profile"); } },
  };
  setMailHttpClient({ fetch: (async (_url, init) => { sent.push(JSON.parse(String(init!.body))); return new Response(JSON.stringify({ id: "mock-mail" })); }) as typeof fetch });
  process.env.RESEND_API_KEY = "re_test_dummy"; process.env.MAIL_FROM = "Prueba <test@example.com>";
  try {
    patient.email = "changed@example.com";
    assert.equal(await processMail(db, "mail"), "enviado");
    assert.deepEqual(sent[0].to, ["issuance@example.com"]);
    doc.buyerEmail = null;
    assert.equal(await processMail(db, "mail"), "sin_correo");
    assert.equal(sent.length, 1, "historical unknown addresses must not be filled from today's profile");
    assert.equal(writes.at(-1).status, "sin_correo");
  } finally {
    patient.email = email;
    if (key === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = key;
    if (from === undefined) delete process.env.MAIL_FROM;
    else process.env.MAIL_FROM = from;
    resetMailHttpClient();
  }
});
