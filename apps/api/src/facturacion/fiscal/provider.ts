/** Fase 5A/5B — interfaz FiscalProvider. MOCK por defecto; adaptador DGII directo con FISCAL_PROVIDER=dgii (./dgii). */
import { DgiiFiscalProvider } from "./dgii/client";
/** One line of a fiscal receipt. */
export type FiscalLine = { description: string; quantity: number; unitCents: number; amountCents: number };
/** Signed XML and security code returned after signing. */
export type SignedPayload = { signedXml: string; signedRfceXml: string | null; securityCode: string | null; qrUrl: string | null };
/** Everything a provider needs to issue an e-CF. */
export type EmitInput = {
  /** Immutable bytes saved before network I/O; retries never invoke document signing. */
  signedPayload?: SignedPayload;
  persistSigned?: (payload: SignedPayload) => Promise<void>;
  beforeSend?: (rfce: boolean) => Promise<void>;
  encf: string; ecfType: string; issuedAt: Date;
  issuer: { taxId: string | null; name: string; address: string | null };
  buyer: { taxId: string | null; name: string | null };
  amountCents: number; itbisCents: number; lines: FiscalLine[];
  /** Nota de crédito: comprobante modificado */
  reference?: { encf: string; issuedAt: Date; reason: string; originalAmountCents?: number };
  /** Opciones DGII configurables por entidad (5B). */
  options?: import("./dgii/xml").EcfOptions;
};
/** Outcome of an e-CF submission. */
export type EmitResult = {
  status: "enviado" | "aceptado" | "aceptado_condicional" | "rechazado";
  trackId?: string | null; reason?: string | null; signedRfceXml?: string | null; signedXml?: string | null; qrUrl?: string | null; securityCode?: string | null;
};
/** The provider did not answer in time (status unknown; must be queried later). */
export class ProviderTimeout extends Error { constructor() { super("timeout"); } }
/** The provider is not available right now. */
export class ProviderUnavailable extends Error {}

/** Contract for issuing, querying and voiding e-CFs. */
export interface FiscalProvider {
  readonly name: string;
  /** Idempotente por e-NCF: reenviar el mismo e-NCF nunca crea otro comprobante. */
  emit(doc: EmitInput): Promise<EmitResult>;
  status(trackId: string, doc: EmitInput): Promise<EmitResult>;
  creditNote(doc: EmitInput): Promise<EmitResult>;
}

/** MOCK (pruebas / sin proveedor). Comportamiento programable: aceptado (defecto), rechazado, timeout, condicional, enviado. */
export class MockFiscalProvider implements FiscalProvider {
  readonly name = "mock";
  script: string[] = [];
  received = new Map<string, EmitResult>();
  emissions = 0;
  private result(doc: EmitInput, s: string): EmitResult {
    const trackId = `MOCK-${doc.encf}`;
    if (s === "rechazado") return { status: "rechazado", trackId, reason: "MOCK: comprobante rechazado (simulado)" };
    const base = { trackId, signedXml: `<!-- MOCK: no es un e-CF real --><MockECF encf="${doc.encf}" tipo="${doc.ecfType}" total="${doc.amountCents}"/>`, qrUrl: `mock://ecf/${doc.encf}`, securityCode: doc.encf.slice(-6) };
    if (s === "enviado") return { status: "enviado", trackId };
    return { ...base, status: s === "aceptado_condicional" ? "aceptado_condicional" : "aceptado" };
  }
  async emit(doc: EmitInput): Promise<EmitResult> {
    const prev = this.received.get(doc.encf);
    const s = this.script.shift() ?? "aceptado";
    if (prev && prev.status !== "enviado") return prev; // idempotente
    if (!prev) this.emissions++;
    const r = this.result(doc, s === "timeout" ? "aceptado" : s);
    this.received.set(doc.encf, r);
    if (s === "timeout") throw new ProviderTimeout(); // recibido, pero sin respuesta
    return r;
  }
  async status(_trackId: string, doc: EmitInput): Promise<EmitResult> {
    const s = this.script.shift() ?? "aceptado";
    if (s === "timeout") throw new ProviderTimeout();
    const r = this.result(doc, s);
    this.received.set(doc.encf, r);
    return r;
  }
  creditNote(doc: EmitInput) { return this.emit(doc); }
}

let current: FiscalProvider | null = null;
/** Current fiscal provider (DGII direct when DRD_ECF is on, otherwise disabled). */
export function fiscalProvider(): FiscalProvider {
  if (current) return current;
  current = process.env.FISCAL_PROVIDER === "dgii" ? new DgiiFiscalProvider() : new MockFiscalProvider();
  return current;
}
/** Test hook: replaces the fiscal provider. */
export function setFiscalProviderForTests(p: FiscalProvider | null): void { current = p; }
