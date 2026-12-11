/**
 * Fase 5B — construcción del XML e-CF / RFCE según los XSD oficiales DGII v1.0 (copiados en ./xsd).
 * Fuente: "Formato Comprobante Fiscal Electrónico (e-CF) V1.0" y XSD publicados en dgii.gov.do.
 * Solo se emiten los campos obligatorios + los opcionales con dato real. Nada inventado.
 */
import type { EmitInput } from "../provider";

/** Raised when the receipt data cannot form a valid e-CF (code says which field). */
export class DgiiDataError extends Error { constructor(readonly code: string) { super(code); } }

/** Opciones de negocio configurables por entidad (enumeraciones tomadas del XSD). */
export type EcfOptions = {
  /** TipoIngresosValidationType: 01..06 */
  tipoIngresos: string;
  /** TipoPagoType: 1 Contado, 2 Crédito, 3 Gratuito */
  tipoPago: string;
  /** IndicadorFacturacionType. Soportado: 4 (Exento). Gravados requieren cálculo de ITBIS (pendiente de configurar). */
  indicadorFacturacion: string;
  /** IndicadorBienoServicioType: 1 Bien, 2 Servicio */
  indicadorBienoServicio: string;
  /** Obligatorio en e-CF 31 (FechaVencimientoSecuencia). */
  fechaVencimientoSecuencia?: Date | null;
  /**
   * Solo comprobantes propios de DoctoresRD (platformEcf): gravado ITBIS 18% (IndicadorFacturacion 1).
   * Con gravado, doc.amountCents = TOTAL con ITBIS, doc.itbisCents = ITBIS y las líneas van netas.
   * Las entidades de facturación siguen limitadas a exento (IND_FACTURACION_SOPORTADO).
   */
  allowGravado?: boolean;
  /** Moneda extranjera (sección OtraMoneda): montos originales en centavos de esa moneda. */
  otraMoneda?: { tipo: "USD"; tipoCambio: number; netCents: number; itbisCents: number; totalCents: number; lineNetCents: number[] } | null;
  /** FormaPago (TablaFormasPago): 1 efectivo, 2 cheque/transferencia, 3 tarjeta… */
  formaPago?: string | null;
};

const TIPO_INGRESOS = ["01", "02", "03", "04", "05", "06"];
const TIPO_PAGO = ["1", "2", "3"];
const IND_FACTURACION_SOPORTADO = ["4"];

/** XML-escapes a string. */
const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
/** Trims, cuts to n chars and XML-escapes. */
const cut = (v: string, n: number) => esc(v.trim().slice(0, n));
/** Cents to "0.00". */
export const money = (c: number) => (c / 100).toFixed(2);
/** Two-digit zero padding. */
const pad = (n: number) => String(n).padStart(2, "0");
/** Hora local de República Dominicana (UTC-4, sin horario de verano). */
const rd = (d: Date) => new Date(d.getTime() - 4 * 3_600_000);
/** DGII date format dd-MM-yyyy in Dominican time. */
export const fecha = (d: Date) => { const x = rd(d); return `${pad(x.getUTCDate())}-${pad(x.getUTCMonth() + 1)}-${x.getUTCFullYear()}`; };
/** DGII date-time format dd-MM-yyyy HH:mm:ss in Dominican time. */
export const fechaHora = (d: Date) => { const x = rd(d); return `${fecha(d)} ${pad(x.getUTCHours())}:${pad(x.getUTCMinutes())}:${pad(x.getUTCSeconds())}`; };
/** RNC (9) or cédula (11) digits, or null. */
export const digits = (v: string | null | undefined) => { const x = (v ?? "").replace(/\D/g, ""); return /^(\d{9}|\d{11})$/.test(x) ? x : null; };
/** XML element, omitted when the value is empty. */
const el = (n: string, v: string | null | undefined) => (v == null || v === "" ? "" : `<${n}>${v}</${n}>`);

/** Validates the e-CF options before building XML. */
function checkOptions(o: EcfOptions) {
  if (!TIPO_INGRESOS.includes(o.tipoIngresos)) throw new DgiiDataError("TIPO_INGRESOS_SIN_CONFIGURAR");
  if (!TIPO_PAGO.includes(o.tipoPago)) throw new DgiiDataError("TIPO_PAGO_SIN_CONFIGURAR");
  if (!IND_FACTURACION_SOPORTADO.includes(o.indicadorFacturacion) && !(o.allowGravado && o.indicadorFacturacion === "1")) throw new DgiiDataError("INDICADOR_FACTURACION_SIN_CONFIGURAR");
  if (!["1", "2"].includes(o.indicadorBienoServicio)) throw new DgiiDataError("INDICADOR_BIEN_SERVICIO_SIN_CONFIGURAR");
}

/** Issuer (emisor) fields of the e-CF. */
export function issuerParts(doc: EmitInput) {
  const rnc = digits(doc.issuer.taxId);
  if (!rnc) throw new DgiiDataError("EMISOR_SIN_RNC");
  if (!doc.issuer.address?.trim()) throw new DgiiDataError("EMISOR_SIN_DIRECCION");
  return { rnc, name: cut(doc.issuer.name, 150), address: cut(doc.issuer.address, 100) };
}

/** e-CF sin firmar (31, 32, 34). `firma` = momento de firma (FechaHoraFirma). */
export function buildEcf(doc: EmitInput, o: EcfOptions, firma: Date): string {
  checkOptions(o);
  const t = doc.ecfType;
  if (!["31", "32", "34"].includes(t)) throw new DgiiDataError("TIPO_ECF_NO_SOPORTADO");
  if (!/^E\d{12}$/.test(doc.encf) || doc.encf.slice(1, 3) !== t) throw new DgiiDataError("ENCF_INVALIDO");
  const em = issuerParts(doc);
  const buyerRnc = digits(doc.buyer.taxId);
  const buyerName = doc.buyer.name?.trim() ? cut(doc.buyer.name, 150) : null;
  if (t === "31" && (!buyerRnc || !buyerName)) throw new DgiiDataError("COMPRADOR_SIN_RNC");
  if (t === "31" && !o.fechaVencimientoSecuencia) throw new DgiiDataError("SECUENCIA_SIN_VENCIMIENTO");
  if (t === "34" && !doc.reference) throw new DgiiDataError("NOTA_SIN_REFERENCIA");
  const taxed = o.indicadorFacturacion === "1";
  if (!taxed && doc.itbisCents !== 0) throw new DgiiDataError("ITBIS_GRAVADO_NO_SOPORTADO");
  const sum = doc.lines.reduce((a, l) => a + l.amountCents, 0);
  if (sum + (taxed ? doc.itbisCents : 0) !== doc.amountCents || !doc.lines.length) throw new DgiiDataError("TOTALES_INCONSISTENTES");
  const om = taxed ? o.otraMoneda ?? null : null;

  let idDoc = el("TipoeCF", t) + el("eNCF", doc.encf);
  if (t === "34") {
    const days = (doc.issuedAt.getTime() - doc.reference!.issuedAt.getTime()) / 86_400_000;
    idDoc += el("IndicadorNotaCredito", days > 30 ? "1" : "0") + el("TipoPago", o.tipoPago);
  } else {
    if (t === "31") idDoc = el("TipoeCF", t) + el("eNCF", doc.encf) + el("FechaVencimientoSecuencia", fecha(o.fechaVencimientoSecuencia!));
    if (taxed) idDoc += el("IndicadorMontoGravado", "0");
    idDoc += el("TipoIngresos", o.tipoIngresos) + el("TipoPago", o.tipoPago);
    if (o.formaPago) idDoc += `<TablaFormasPago><FormaDePago>${el("FormaPago", o.formaPago)}${el("MontoPago", money(doc.amountCents))}</FormaDePago></TablaFormasPago>`;
  }
  const comprador = el("RNCComprador", buyerRnc) + el("RazonSocialComprador", buyerName);
  const items = doc.lines.map((l, i) =>
    `<Item>${el("NumeroLinea", String(i + 1))}${el("IndicadorFacturacion", o.indicadorFacturacion)}${el("NombreItem", cut(l.description || "Servicio", 80))}${el("IndicadorBienoServicio", o.indicadorBienoServicio)}${el("CantidadItem", l.quantity.toFixed(2))}${el("PrecioUnitarioItem", (l.amountCents / l.quantity / 100).toFixed(4))}${om ? `<OtraMonedaDetalle>${el("PrecioOtraMoneda", (om.lineNetCents[i] / l.quantity / 100).toFixed(4))}${el("MontoItemOtraMoneda", money(om.lineNetCents[i]))}</OtraMonedaDetalle>` : ""}${el("MontoItem", money(l.amountCents))}</Item>`).join("");
  let ref = "";
  if (t === "34") {
    const r = doc.reference!;
    const codigo = r.originalAmountCents != null && r.originalAmountCents === doc.amountCents ? "1" : "3"; // 1 Anula / 3 Corrige montos
    ref = `<InformacionReferencia>${el("NCFModificado", r.encf)}${el("FechaNCFModificado", fecha(r.issuedAt))}${el("CodigoModificacion", codigo)}${el("RazonModificacion", r.reason ? cut(r.reason, 90) : null)}</InformacionReferencia>`;
  }
  return `<?xml version="1.0" encoding="utf-8"?><ECF><Encabezado>${el("Version", "1.0")}<IdDoc>${idDoc}</IdDoc>` +
    `<Emisor>${el("RNCEmisor", em.rnc)}${el("RazonSocialEmisor", em.name)}${el("DireccionEmisor", em.address)}${el("FechaEmision", fecha(doc.issuedAt))}</Emisor>` +
    (comprador || t !== "34" ? `<Comprador>${comprador}</Comprador>` : "") +
    (taxed
      ? `<Totales>${el("MontoGravadoTotal", money(sum))}${el("MontoGravadoI1", money(sum))}${el("ITBIS1", "18")}${el("TotalITBIS", money(doc.itbisCents))}${el("TotalITBIS1", money(doc.itbisCents))}${el("MontoTotal", money(doc.amountCents))}</Totales>` +
        (om ? `<OtraMoneda>${el("TipoMoneda", om.tipo)}${el("TipoCambio", om.tipoCambio.toFixed(4))}${el("MontoGravadoTotalOtraMoneda", money(om.netCents))}${el("MontoGravado1OtraMoneda", money(om.netCents))}${el("TotalITBISOtraMoneda", money(om.itbisCents))}${el("TotalITBIS1OtraMoneda", money(om.itbisCents))}${el("MontoTotalOtraMoneda", money(om.totalCents))}</OtraMoneda>` : "")
      : `<Totales>${el("MontoExento", money(doc.amountCents))}${el("MontoTotal", money(doc.amountCents))}</Totales>`) + `</Encabezado>` +
    `<DetallesItems>${items}</DetallesItems>${ref}${el("FechaHoraFirma", fechaHora(firma))}</ECF>`;
}

/** Resumen de Factura de Consumo (RFCE, tipo 32 < umbral). Requiere el código de seguridad del e-CF firmado. */
export function buildRfce(doc: EmitInput, o: EcfOptions, codigoSeguridad: string): string {
  checkOptions(o);
  const em = issuerParts(doc);
  const buyerRnc = digits(doc.buyer.taxId);
  const buyerName = doc.buyer.name?.trim() ? cut(doc.buyer.name, 150) : null;
  return `<?xml version="1.0" encoding="utf-8"?><RFCE><Encabezado>${el("Version", "1.0")}<IdDoc>${el("TipoeCF", "32")}${el("eNCF", doc.encf)}${el("TipoIngresos", o.tipoIngresos)}${el("TipoPago", o.tipoPago)}</IdDoc>` +
    `<Emisor>${el("RNCEmisor", em.rnc)}${el("RazonSocialEmisor", em.name)}${el("FechaEmision", fecha(doc.issuedAt))}</Emisor>` +
    `<Comprador>${el("RNCComprador", buyerRnc)}${el("RazonSocialComprador", buyerName)}</Comprador>` +
    (o.indicadorFacturacion === "1"
      ? `<Totales>${el("MontoGravadoTotal", money(doc.amountCents - doc.itbisCents))}${el("MontoGravadoI1", money(doc.amountCents - doc.itbisCents))}${el("TotalITBIS", money(doc.itbisCents))}${el("TotalITBIS1", money(doc.itbisCents))}${el("MontoTotal", money(doc.amountCents))}`
      : `<Totales>${el("MontoExento", money(doc.amountCents))}${el("MontoTotal", money(doc.amountCents))}`) +
    `</Totales>${el("CodigoSeguridadeCF", esc(codigoSeguridad))}</Encabezado></RFCE>`;
}
