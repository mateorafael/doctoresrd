/**
 * Fase 5B — adaptador DGII directo (FiscalProvider). Servicios según "Descripción Técnica de Servicios DGII":
 *  - autenticación: GET {base}/autenticacion/api/autenticacion/semilla → firmar → POST validarsemilla (multipart "xml") → {token, expira}
 *  - recepción e-CF: POST {base}/recepcion/api/facturaselectronicas (multipart "xml") → {trackId}
 *  - consulta resultado: GET {base}/consultaresultado/api/consultas/estado?trackid= → {codigo, estado, mensajes}
 *  - RFCE (tipo 32 < umbral): POST https://fc.dgii.gov.do/{amb}/recepcionfc/api/recepcion/ecf → {codigo, estado, mensajes} (síncrono)
 * Ambiente por env DGII_AMBIENTE: test → testecf, cert → certecf, prod → ecf. Sin certificado: ProviderUnavailable.
 */
import { isDemoMode } from "../../../config/demoMode";
import { isFreeMode } from "../../../services/freeMode";
import { moduleLogger } from "../../../observability/logger";
import { ProviderTimeout, ProviderUnavailable, type EmitInput, type EmitResult, type FiscalProvider, type SignedPayload } from "../provider";
import { buildEcf, buildRfce, DgiiDataError, fecha, fechaHora, issuerParts, digits, money, type EcfOptions } from "./xml";
import { securityCode, signingKeyFromEnv, signXml, type SigningKey } from "./sign";

const log = moduleLogger("facturacion.dgii");

/**
 * Production DGII for the platform's own e-CFs: ALL of these must hold (future, explicit decision):
 * DGII_PRODUCTION_ENABLED=1, DGII_AMBIENTE=prod, PLATFORM_ECF_PRODUCTION=1 and FREE_MODE off.
 */
export function platformProductionAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.DGII_PRODUCTION_ENABLED === "1" && env.DGII_AMBIENTE === "prod" && env.PLATFORM_ECF_PRODUCTION === "1" && !isFreeMode(env);
}

/** DGII e-CF environment: test, certification or production. */
export type DgiiAmbiente = "testecf" | "certecf" | "ecf";
/** DGII environment from DGII_AMBIENTE (defaults to test). */
export function ambienteFromEnv(v = process.env.DGII_AMBIENTE): DgiiAmbiente {
  return v === "prod" ? "ecf" : v === "cert" ? "certecf" : "testecf";
}
/** Umbral RFCE en centavos (RD$250,000 según norma; configurable por env DGII_RFCE_UMBRAL en pesos). */
const rfceUmbralCents = () => Math.round(Number(process.env.DGII_RFCE_UMBRAL ?? 250000) * 100);

/** DGII service URLs for an environment. */
export function urls(amb: DgiiAmbiente) {
  const base = `https://ecf.dgii.gov.do/${amb}`;
  const fcAmb = amb === "certecf" ? "Certecf" : amb; // la ruta de certificación FC usa "Certecf"
  return {
    semilla: `${base}/autenticacion/api/autenticacion/semilla`,
    validarSemilla: `${base}/autenticacion/api/autenticacion/validarsemilla`,
    recepcion: `${base}/recepcion/api/facturaselectronicas`,
    trackIds: (rnc: string, encf: string) => `${base}/consultatrackids/api/trackids/consulta?rncemisor=${rnc}&encf=${encodeURIComponent(encf)}`,
    resultado: (trackId: string) => `${base}/consultaresultado/api/consultas/estado?trackid=${encodeURIComponent(trackId)}`,
    recepcionFc: `https://fc.dgii.gov.do/${fcAmb}/recepcionfc/api/recepcion/ecf`,
  };
}

/** URL del código QR (Representación Impresa). */
function qrUrl(doc: EmitInput, firma: Date, code: string, rfce: boolean, amb: DgiiAmbiente = ambienteFromEnv()): string {
  const rnc = issuerParts(doc).rnc;
  const q = (o: Record<string, string>) => new URLSearchParams(o).toString();
  if (rfce) return `https://fc.dgii.gov.do/eCF/ConsultaTimbreFC?${q({ RncEmisor: rnc, ENCF: doc.encf, MontoTotal: money(doc.amountCents), CodigoSeguridad: code })}`;
  return `https://ecf.dgii.gov.do/${amb}/ConsultaTimbre?${q({
    RncEmisor: rnc, RncComprador: digits(doc.buyer.taxId) ?? "", ENCF: doc.encf, FechaEmision: fecha(doc.issuedAt),
    MontoTotal: money(doc.amountCents), FechaFirma: fechaHora(firma), CodigoSeguridad: code,
  })}`;
}

type Fetch = typeof fetch;
type Msg = { valor?: string; codigo?: string | number };
/** DGII messages joined into readable reasons. */
const reasons = (m?: Msg[]) => (m ?? []).map((x) => `${x.codigo ?? ""} ${x.valor ?? ""}`.trim()).filter(Boolean).join("; ").slice(0, 500) || null;

/** Maps a DGII status code to our receipt status. */
export function mapCodigo(codigo: number | string | undefined, estado?: string): EmitResult["status"] {
  const c = Number(codigo);
  if (c === 1) return "aceptado";
  if (c === 2) return "rechazado";
  if (c === 4) return "aceptado_condicional";
  if (Number.isNaN(c) && estado) {
    const e = estado.toLowerCase();
    if (e.includes("condicional")) return "aceptado_condicional";
    if (e.startsWith("aceptado")) return "aceptado";
    if (e.startsWith("rechazado")) return "rechazado";
  }
  return "enviado"; // 0 no encontrado / 3 en proceso
}

/** Fiscal provider that talks to DGII directly (only when DRD_ECF is enabled). */
export class DgiiFiscalProvider implements FiscalProvider {
  readonly name = "dgii";
  private token: { value: string; until: number } | null = null;
  constructor(
    private opts: { origin?: "desktop" | "platform"; ambiente?: DgiiAmbiente; key?: () => SigningKey; fetch?: Fetch; timeoutMs?: number; now?: () => Date } = {},
  ) {}
  private get amb() { return this.opts.ambiente ?? ambienteFromEnv(); }
  private assertAllowed(): void {
    if (isDemoMode()) throw new ProviderUnavailable("DGII_MODO_DEMO"); // the demo never talks to DGII
    // DoctoresRD's OWN subscription e-CFs (platformEcf, emisor = the operator's RNC). Test/cert
    // environments are not fiscal and run even in FREE_MODE; production needs every flag below.
    if (this.opts.origin === "platform") {
      if (this.amb === "ecf" && !platformProductionAllowed()) throw new ProviderUnavailable("DGII_PRODUCCION_NO_AUTORIZADA");
      return;
    }
    // This adapter is legacy/shared code, NOT permission for the web API to emit.
    // The web factory never supplies a desktop origin. No environment flag can
    // change that boundary; only a desktop runtime may explicitly opt in.
    if (this.opts.origin !== "desktop") throw new ProviderUnavailable("DGII_SOLO_ESCRITORIO");
    if (isFreeMode()) throw new ProviderUnavailable("DGII_FREE_MODE");
    if (this.amb === "ecf" && (process.env.DGII_PRODUCTION_ENABLED !== "1" || process.env.DGII_AMBIENTE !== "prod"))
      throw new ProviderUnavailable("DGII_PRODUCCION_NO_AUTORIZADA");
  }
  private key(): SigningKey {
    try { return (this.opts.key ?? signingKeyFromEnv)(); } catch { throw new ProviderUnavailable("DGII_CERT_SIN_CONFIGURAR"); }
  }
  private async call(url: string, init: RequestInit = {}): Promise<Response> {
    this.assertAllowed();
    const f = this.opts.fetch ?? fetch;
    try {
      const r = await f(url, { ...init, signal: AbortSignal.timeout(this.opts.timeoutMs ?? 30_000) });
      if (r.status >= 500 || r.status === 429) throw new ProviderUnavailable(`HTTP ${r.status}`);
      return r;
    } catch (e) {
      if (e instanceof ProviderUnavailable) throw e;
      if ((e as Error).name === "TimeoutError" || (e as Error).name === "AbortError") throw new ProviderTimeout();
      throw new ProviderUnavailable("red");
    }
  }
  private form(name: string, xml: string) {
    const fd = new FormData();
    fd.append("xml", new Blob([xml], { type: "text/xml" }), name);
    return fd;
  }
  /** Token Bearer (≈1 h); se renueva 5 min antes de expirar. */
  async auth(): Promise<string> {
    this.assertAllowed();
    const now = Date.now();
    if (this.token && this.token.until > now) return this.token.value;
    const u = urls(this.amb);
    const seed = await (await this.call(u.semilla)).text();
    if (!seed.includes("<SemillaModel")) throw new ProviderUnavailable("semilla");
    // DGII verifies the seed without preserving whitespace: sign it minified or it answers "Firma del certificado invalida".
    const signed = signXml(seed.replace(/^\uFEFF/, "").replace(/>\s+</g, "><").trim(), this.key()).xml;
    const r = await this.call(u.validarSemilla, { method: "POST", body: this.form("semilla.xml", signed) });
    if (!r.ok) throw new ProviderUnavailable(`auth ${r.status}`);
    const j = (await r.json()) as { token?: string; expira?: string };
    if (!j.token) throw new ProviderUnavailable("auth");
    const exp = j.expira ? Date.parse(j.expira) : now + 3_600_000;
    this.token = { value: j.token, until: (Number.isNaN(exp) ? now + 3_600_000 : exp) - 300_000 };
    return j.token;
  }

  /** Construye y firma (sin red). Expuesto para pruebas y para la representación impresa. */
  sign(doc: EmitInput): { xml: string; securityCode: string; firma: Date; rfce: boolean; rfceXml: string | null } {
    const o = doc.options as EcfOptions | undefined;
    if (!o) throw new DgiiDataError("OPCIONES_DGII_SIN_CONFIGURAR");
    const firma = (this.opts.now ?? (() => new Date()))();
    const k = this.key();
    const signed = signXml(buildEcf(doc, o, firma), k);
    const code = securityCode(signed.signatureValue);
    const rfce = doc.ecfType === "32" && doc.amountCents < rfceUmbralCents();
    return { xml: signed.xml, securityCode: code, firma, rfce, rfceXml: rfce ? signXml(buildRfce(doc, o, code), k).xml : null };
  }

  async emit(doc: EmitInput): Promise<EmitResult> {
    this.assertAllowed();
    let base: SignedPayload;
    if (doc.signedPayload) {
      base = doc.signedPayload;
      // Historical RFCE rows only saved the full ECF. They cannot be silently
      // re-signed to invent a missing summary; reconciliation is required.
      if (!base.signedRfceXml && doc.ecfType === "32" && doc.amountCents < rfceUmbralCents())
        throw new DgiiDataError("RFCE_FIRMA_NO_GUARDADA");
    } else {
      const s = this.sign(doc);
      base = { signedXml: s.xml, signedRfceXml: s.rfceXml, securityCode: s.securityCode, qrUrl: qrUrl(doc, s.firma, s.securityCode, s.rfce, this.amb) };
      // Durable before even authentication: a timeout cannot lose the signed bytes.
      if (doc.persistSigned) await doc.persistSigned(base);
    }
    const rnc = issuerParts(doc).rnc;
    const token = await this.auth();
    const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };
    if (base.signedRfceXml) {
      if (doc.beforeSend) await doc.beforeSend(true);
      const r = await this.call(urls(this.amb).recepcionFc, { method: "POST", headers, body: this.form(`${rnc}${doc.encf}.xml`, base.signedRfceXml) });
      const j = (await r.json().catch(() => ({}))) as { codigo?: number; estado?: string; mensajes?: Msg[] };
      if (!r.ok && j.codigo == null) throw new ProviderUnavailable(`fc ${r.status}`);
      const status = mapCodigo(j.codigo, j.estado);
      log.info({ ecfType: doc.ecfType, status, http: r.status }, "dgii rfce");
      return { ...base, status, trackId: null, reason: status === "rechazado" ? reasons(j.mensajes) : null };
    }
    // Idempotencia: si un envío previo llegó pero se perdió la respuesta (timeout), reutilizar su trackId.
    const prev = await this.existingTrackId(rnc, doc.encf, headers);
    if (prev) return { ...base, status: "enviado", trackId: prev };
    if (doc.beforeSend) await doc.beforeSend(false);
    const r = await this.call(urls(this.amb).recepcion, { method: "POST", headers, body: this.form(`${rnc}${doc.encf}.xml`, base.signedXml) });
    const j = (await r.json().catch(() => ({}))) as { trackId?: string; error?: string; mensaje?: string };
    log.info({ ecfType: doc.ecfType, http: r.status, hasTrack: Boolean(j.trackId) }, "dgii recepcion");
    if (!j.trackId) {
      if (r.status >= 400 && r.status < 500) return { ...base, status: "rechazado", reason: (j.mensaje ?? j.error ?? `HTTP ${r.status}`).slice(0, 500) };
      throw new ProviderUnavailable("sin trackId");
    }
    return { ...base, status: "enviado", trackId: j.trackId };
  }

  private async existingTrackId(rnc: string, encf: string, headers: Record<string, string>): Promise<string | null> {
    const r = await this.call(urls(this.amb).trackIds(rnc, encf), { headers });
    if (!r.ok) return null;
    const j = (await r.json().catch(() => null)) as { trackId?: string } | { trackId?: string }[] | null;
    const list = Array.isArray(j) ? j : j ? [j] : [];
    return list.find((x) => x?.trackId)?.trackId ?? null;
  }

  async status(trackId: string): Promise<EmitResult> {
    const token = await this.auth();
    const r = await this.call(urls(this.amb).resultado(trackId), { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
    if (!r.ok) throw new ProviderUnavailable(`estado ${r.status}`);
    const j = (await r.json()) as { codigo?: number; estado?: string; mensajes?: Msg[] };
    const status = mapCodigo(j.codigo, j.estado);
    return { status, trackId, reason: status === "rechazado" ? reasons(j.mensajes) : null };
  }
  creditNote(doc: EmitInput) { return this.emit(doc); }
}
