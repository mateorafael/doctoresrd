/** Facturación — API client (owner at /facturacion, staff at /auxiliares/portal/facturacion) + pure helpers. */
import { request, requestBlob } from "../api/client";
import { ownerToken } from "../auxiliares/api";

/** Billing entity. */
export type Entity = { id: string; type: "doctor" | "pharmacy" | "laboratory"; name: string; rnc: string | null; cedula: string | null; licenseNumber: string | null; address: string | null; phone: string | null; hasLogo: boolean; hasStamp: boolean; settings: Record<string, unknown>; active: boolean };
/** Encounter line. */
export type Line = { id: string; position: number; kind: string; description: string; quantity: number; quantityRecorded: boolean; serviceId: string | null };
/** Billing encounter. */
export type Encounter = {
  id: string; number: number; patientId: string; patientName: string | null; professionalId: string; serviceDate: string; type: string; status: string;
  dxPrimary: string | null; dxSecondary: string[]; arsId: string | null; plan: string | null; authorizationStatus: string; authorizationNumber: string | null; notes: string[]; backfilled: boolean; lines: Line[]; billAs?: string | null; calculo?: Summary; cobro?: Cobro | null;
};
/** Totals of an encounter. */
export type Summary = { mode: string | null; tarifaCents: number; cubreArsCents: number; pacientePagaCents: number; flags: string[]; confirmable: boolean; claimable: boolean; snapshot?: boolean };
type CalcLine = { id?: string; description: string; quantity: number; source: string | null; unitCents: number | null; tarifaCents: number; cubreArsCents: number; pacientePagaCents: number; coverageBp: number | null; copayCents: number; requiresAuth: boolean; flags: string[] };
/** Calculation of an encounter. */
export type Calculo = Summary & { lines: CalcLine[]; arsId: string | null; plan: string | null; serviceIds: (string | null)[] };
/** Charge. */
export type Charge = { id: string; lineId: string; description: string; quantity: number; unitCents: number; tarifaCents: number; cubreArsCents: number; pacientePagaCents: number; coverageBp: number; copayCents: number; source: string; manualReason: string | null };
/** Encounter detail. */
export type Detail = { encounter: Encounter; insurances: { id: string; arsName: string; plan: string | null; validTo: string | null; active: boolean }[]; calculo: Calculo; resumen: Summary; charges: Charge[] };
type ConfirmResult = { id: string; ok: boolean; code?: string; flags?: string[] };
/** Warning labels. */
export const FLAG_LABEL: Record<string, string> = {
  sin_tarifa: "Sin tarifa", cobertura_pendiente: "Cobertura pendiente de configurar", falta_autorizacion: "Falta número de autorización", seguro_vencido: "Seguro vencido",
};
/** Warnings that block confirming an encounter. */
export const BLOCKING_FLAGS = new Set(["sin_tarifa", "cobertura_pendiente", "seguro_vencido"]);
/** ARS with provider code. */
export type Ars = { id: string; name: string; providerCode: string | null };

/** Catalog service. */
export type Service = { id: string; code: string | null; description: string; kind: string; particularPriceCents: number | null; active: boolean };
/** Tariff version. */
export type TariffVersion = { id: string; arsId: string; plan: string; version: number; validFrom: string; status: string; items: number; createdAt: string };
/** Tariff import. */
export type ImportInfo = { id: string; arsId: string; plan: string; fileName: string; status: string; createdAt: string; appliedAt: string | null };
/** Tariff import row. */
export type ImportRow = {
  row: number; code: string | null; description: string; priceCents: number | null; coverageBp: number | null; copayCents: number | null; requiresAuth: boolean | null; error?: string;
  status: "ok" | "revisar" | "error" | "descartada"; serviceId: string | null; matchedBy: string | null; suggestion: { serviceId: string; description: string; pct: number } | null; change?: string; previousCents?: number | null;
};
/** Tariff import analysis. */
export type Analysis = {
  sheets: string[]; sheet: string; merged: string[]; detection: { headerRow: number | null; needsManual: boolean; reasons: string[] }; preview: string[][];
  headerRow: number | null; endRow: number | null; scale: string; cols: Record<string, number>; mappingError?: string | null; rows: ImportRow[]; skipped: number;
  summary: { total: number; ok: number; revisar: number; error: number; descartadas: number; sube: number; baja: number; nuevo: number; igual: number };
};
/** Column labels. */
export const FIELD_LABEL: Record<string, string> = { codigo: "Código", descripcion: "Descripción", tarifa: "Tarifa", cobertura: "% Cobertura", copago: "Copago", autorizacion: "Autorización" };
/** Row status labels. */
export const ROW_STATUS_LABEL: Record<string, string> = { ok: "OK", revisar: "A revisar", error: "Error", descartada: "Descartada" };
/** Price change labels. */
export const CHANGE_LABEL: Record<string, string> = { nuevo: "Nueva", sube: "Sube", baja: "Baja", igual: "Igual" };
/** Basis points to percent text. */
export const pct = (bp: number | null) => (bp === null ? PENDING : `${(bp / 100).toFixed(2).replace(/\.00$/, "")}%`);

/** Text for values not configured yet. */
export const PENDING = "pendiente de configurar";
/** Encounter type labels. */
export const TYPE_LABEL: Record<string, string> = { consulta: "Consulta", procedimiento: "Procedimiento", laboratorio: "Laboratorio", farmacia: "Farmacia", otro: "Otro" };
/** Encounter status labels. */
export const STATUS_LABEL: Record<string, string> = {
  sin_facturar: "Sin facturar", confirmado: "Confirmado", enviado_ars: "Enviado a ARS", pagado_parcial: "Pagado parcial", pagado: "Pagado", glosado: "Glosado", anulado: "Anulado",
};
/** ARS authorization labels. */
export const AUTH_LABEL: Record<string, string> = { pendiente: "Autorización pendiente", obtenida: "Autorización obtenida", no_requerida: "No requiere autorización" };

/** Integer cents → "RD$1,234.56". Null/undefined → "pendiente de configurar". */
export function money(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return PENDING;
  const neg = cents < 0;
  const a = Math.abs(cents);
  const s = `${Math.floor(a / 100).toLocaleString("en-US")}.${String(a % 100).padStart(2, "0")}`;
  return `${neg ? "-" : ""}RD$${s}`;
}
/** "1,234.5" / "1234,50" → cents (integer) or null. */
export function parseMoney(v: string): number | null {
  const t = v.replace(/[RD$\s]/gi, "");
  if (!t) return null;
  const norm = /,\d{1,2}$/.test(t) && !/\.\d/.test(t) ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  if (!/^-?\d+(\.\d{1,2})?$/.test(norm)) return null;
  const [i, d = ""] = norm.replace("-", "").split(".");
  const c = Number(i) * 100 + Number((d + "00").slice(0, 2));
  return norm.startsWith("-") ? -c : c;
}
/** Date in Spanish, Dominican time. */
export const dateDr = (iso: string) => new Date(iso).toLocaleDateString("es-DO", { timeZone: "America/Santo_Domingo", year: "numeric", month: "2-digit", day: "2-digit" });

/** Payment status of an encounter. */
export type Cobro = { status: string; color: "gris" | "ambar" | "rojo" | "verde"; arsPendienteCents: number; pacientePendienteCents: number; glosaAbiertaCents: number; glosaAceptadaCents: number; charges: { cubre: number; paciente: number } };
/** Payment. */
export type Payment = { id: string; payer: "paciente" | "ars"; method: string; amountCents: number; paidAt: string; reference: string | null; batch: string | null };
/** Glosa (ARS objection). */
export type Glosa = { id: string; amountCents: number; reason: string; status: string; createdAt: string; events: { id: string; fromStatus: string | null; toStatus: string; note: string | null; at: string }[] };
/** Payments of an encounter. */
export type Cobros = { ledger: Cobro | null; payments: Payment[]; glosas: Glosa[]; sent: { at: string | null; channel: string | null; reference: string | null } };
/** Receivables row by age. */
export type CxcRow = { key: string; "0-30": number; "31-60": number; "61-90": number; "+90": number; total: number; glosaAbierta: number; encuentros: number };
/** Payment color labels. */
export const COLOR_LABEL = { verde: "Todo cobrado", ambar: "Falta cobrar", rojo: "Glosa abierta", gris: "Sin confirmar" } as const;
/** Payment method labels. */
export const METHOD_LABEL: Record<string, string> = { efectivo: "Efectivo", tarjeta: "Tarjeta", transferencia: "Transferencia", cheque: "Cheque", otro: "Otro" };
/** Glosa status labels. */
export const GLOSA_LABEL: Record<string, string> = { abierta: "Abierta", aceptada: "Aceptada", reclamada: "Reclamada de nuevo", anulada: "Anulada" };

/** Fiscal receipt. */
export type FiscalDoc = { id: string; encounterId: string; kind: "factura" | "nota_credito"; recipient: "paciente" | "ars"; ecfType: string | null; amountCents: number; status: string; encf: string | null; issuedAt: string | null; rejectReason: string | null; attempts: number; lastError: string | null; replacesId: string | null; referencesId: string | null; createdAt: string; releasedAt?: string | null };
/** Receipt email. */
export type FiscalMail = { id: string; status: string; attempts: number; lastError: string | null; sentAt: string | null; createdAt: string };
/** Email status labels. */
export const MAIL_LABEL: Record<string, string> = { pendiente: "En cola", enviando: "Enviando", enviado: "Enviado", sin_correo: "Paciente sin correo (descargable)", fallido: "No se pudo enviar" };
/** Receipt alert counts. */
export type FiscalAlerts = { rechazados: number; reintentando: number; configuracionPendiente: number; total: number };
/** Receipt status labels. */
export const FISCAL_LABEL: Record<string, string> = { pendiente_envio: "Por enviar", enviado: "Enviado, esperando respuesta", aceptado: "Aceptado", aceptado_condicional: "Aceptado condicional", rechazado: "Rechazado", anulado: "Anulado" };
/** Receipt error labels. */
export const FISCAL_ERR: Record<string, string> = { TIPO_ECF_SIN_CONFIGURAR: "Tipo de e-CF pendiente de configurar", SECUENCIA_SIN_CONFIGURAR: "Secuencia de e-NCF pendiente de configurar", TIMEOUT: "Sin respuesta; se reintenta", PROVEEDOR_NO_DISPONIBLE: "Servicio no disponible; se reintenta", TIPO_INGRESOS_SIN_CONFIGURAR: "Tipo de ingresos pendiente de configurar", EMISOR_SIN_RNC: "Falta el RNC del emisor", EMISOR_SIN_DIRECCION: "Falta la dirección del emisor", COMPRADOR_SIN_RNC: "Falta el RNC del comprador", SECUENCIA_SIN_VENCIMIENTO: "Falta la fecha de vencimiento de la secuencia", ITBIS_GRAVADO_NO_SOPORTADO: "ITBIS gravado aún no soportado", NOTA_SIN_REFERENCIA: "Nota de crédito sin comprobante de referencia", CORREO_NO_CONFIGURADO: "Envío de correo no configurado", CORREO_INVALIDO: "Correo del paciente inválido", ENVIO_FALLIDO: "Falló el envío; se reintenta" };
/** Claim state of an encounter. */
export type ClaimInfo = { reclamable: boolean; motivo: string | null; cubreArsCents: number; claims: { id: string; batchId: string | null; encf: string; cubreArsCents: number; createdAt: string }[]; attachments: { id: string; kind: string; reference: string }[] };
/** Claim batch. */
export type ClaimBatch = { id: string; arsId: string; period: string; cubreArsCents: number; included: number; excluded: { number: number; reason: string; motivo: string }[]; createdAt: string };
/** Attachment type labels. */
export const ATTACH_LABEL: Record<string, string> = { orden_medica: "Orden médica", receta: "Receta", resultado_laboratorio: "Resultado de laboratorio" };
/** Owner or auxiliar. */
export type FactKind = "owner" | "staff";
/** Facturación endpoints for owner or auxiliar. */
export function factApi(kind: FactKind) {
  const base = kind === "owner" ? "/facturacion" : "/auxiliares/portal/facturacion";
  const tok = kind === "owner" ? ownerToken() : null;
  const get = <T,>(p: string) => request<T>(`${base}${p}`, {}, tok);
  const send = <T,>(method: string, p: string, b?: unknown) => request<T>(`${base}${p}`, { method, ...(b !== undefined ? { body: JSON.stringify(b) } : {}) }, tok);
  return {
    kind,
    base,
    get,
    send,
    blob: (p: string) => requestBlob(`${base}${p}`, tok ?? ""),
    entity: () => get<{ activated: boolean; isOwner: boolean; entity?: Entity }>("/entidad"),
    activate: () => send<{ entity: Entity }>("POST", "/entidad/activar", {}),
    saveEntity: (b: Partial<Entity> & { logo?: string | null; stamp?: string | null }) => send<{ entity: Entity }>("PATCH", "/entidad", b),
    ars: () => get<{ ars: Ars[] }>("/ars"),
    setProviderCode: (arsId: string, code: string) => send("PUT", `/ars/${encodeURIComponent(arsId)}/codigo-prestador`, { code }),
    encounters: (q: Record<string, string>) => get<{ total: number; page: number; pageSize: number; encounters: Encounter[] }>(`/encuentros?${new URLSearchParams(q)}`),
    encounter: (id: string) => get<Detail>(`/encuentros/${encodeURIComponent(id)}`),
    patchEncounter: (id: string, b: Record<string, unknown>) => send<{ calculo: Calculo }>("PATCH", `/encuentros/${encodeURIComponent(id)}`, b),
    patchLine: (id: string, lineId: string, b: Record<string, unknown>) => send<{ calculo: Calculo }>("PATCH", `/encuentros/${encodeURIComponent(id)}/lineas/${encodeURIComponent(lineId)}`, b),
    confirm: (id: string) => send<ConfirmResult>("POST", `/encuentros/${encodeURIComponent(id)}/confirmar`, {}),
    confirmBatch: (ids: string[]) => send<{ confirmed: number; results: ConfirmResult[] }>("POST", "/encuentros/confirmar-lote", { ids }),
    cobros: (id: string) => get<Cobros>(`/encuentros/${encodeURIComponent(id)}/cobros`),
    pay: (id: string, b: Record<string, unknown>) => send<{ ledger: Cobro }>("POST", `/encuentros/${encodeURIComponent(id)}/pagos`, b),
    markSent: (id: string, b: Record<string, unknown>) => send("POST", `/encuentros/${encodeURIComponent(id)}/enviado`, b),
    glosa: (id: string, status: string, note: string) => send("POST", `/glosas/${encodeURIComponent(id)}/estado`, { status, note }),
    cxc: (corte?: string) => get<{ asOf: string; rows: CxcRow[] }>(`/cxc${corte ? `?corte=${corte}` : ""}`),
    reminders: () => get<{ enviarDias: number; cobrarDias: number; porEnviar: { id: string; number: number }[]; porCobrar: { id: string; number: number }[] }>("/recordatorios"),
    fiscal: (estado?: string) => get<{ docs: FiscalDoc[]; alertas: FiscalAlerts }>(`/comprobantes${estado ? `?estado=${estado}` : ""}`),
    fiscalRetry: (id: string) => send<{ result: string }>("POST", `/comprobantes/${id}/reintentar`, {}),
    fiscalReissue: (id: string, b: Record<string, unknown>) => send<{ doc: { id: string } }>("POST", `/comprobantes/${id}/reemitir`, b),
    fiscalCredit: (id: string, b: Record<string, unknown>) => send<{ doc: { id: string } }>("POST", `/comprobantes/${id}/nota-credito`, b),
    fiscalDetail: (id: string) => get<{ doc: FiscalDoc; mails: FiscalMail[] }>(`/comprobantes/${id}`),
    fiscalEmit: (id: string) => send<{ result: string }>("POST", `/comprobantes/${id}/emitir`, {}),
    fiscalMail: (id: string) => send<{ mail: FiscalMail }>("POST", `/comprobantes/${id}/enviar-correo`, {}),
    claim: (id: string) => get<ClaimInfo>(`/encuentros/${id}/reclamacion`),
    claimCreate: (id: string) => send<{ claim: { id: string } }>("POST", `/encuentros/${id}/reclamacion`, {}),
    attachAdd: (id: string, b: { kind: string; reference: string }) => send<{ attachment: { id: string } }>("POST", `/encuentros/${id}/adjuntos`, b),
    attachDel: (id: string, aid: string) => send<{ ok: true }>("DELETE", `/encuentros/${id}/adjuntos/${aid}`, undefined),
    dashboard: (desde: string, hasta: string, vista: DashView) => get<Dashboard>(`/dashboard?desde=${desde}&hasta=${hasta}&vista=${vista}`),
    monthlyReports: () => get<{ reports: { id: string; period: string; createdAt: string }[] }>("/reportes/mensuales"),
    batches: () => get<{ batches: ClaimBatch[] }>("/reclamaciones/lotes"),
    batchCreate: (b: { arsId: string; periodo: string }) => send<{ batch: { id: string; cubreArsCents: number }; included: number; excluded: ClaimBatch["excluded"] }>("POST", "/reclamaciones/lotes", b),
    templates: () => get<{ defaultTitle: string; templates: { arsId: string; title: string; intro: string | null; footer: string | null }[] }>("/reclamaciones/plantillas"),
    templateSave: (b: Record<string, unknown>) => send<{ template: unknown }>("PUT", "/reclamaciones/plantillas", b),
    fiscalVoid: (id: string) => send<{ ok: true }>("POST", `/comprobantes/${id}/anular`, {}),
    saveSettings: (b: Record<string, unknown>) => send<{ settings: Record<string, unknown> }>("PATCH", "/entidad/ajustes", b),
    icd10: (q: string) => get<{ codes: { code: string; description: string }[] }>(`/cie10?q=${encodeURIComponent(q)}`),
    services: (q = "") => get<{ services: Service[] }>(`/servicios?todos=1${q ? `&q=${encodeURIComponent(q)}` : ""}`),
    createService: (b: { code?: string; description: string; kind?: string; particularPrice?: string }) => send<{ service: Service }>("POST", "/servicios", b),
    updateService: (id: string, b: Record<string, unknown>) => send<{ service: Service }>("PATCH", `/servicios/${id}`, b),
    tariffs: () => get<{ versions: TariffVersion[]; imports: ImportInfo[] }>("/tarifarios"),
    revertVersion: (id: string) => send("POST", `/tarifarios/versiones/${id}/revertir`, {}),
    importFile: (b: { arsId: string; plan: string; fileName: string; fileBase64: string }) => send<{ import: ImportInfo; analysis: Analysis }>("POST", "/tarifarios/importar", b),
    getImport: (id: string) => get<{ import: ImportInfo; analysis: Analysis }>(`/tarifarios/importaciones/${id}`),
    patchImport: (id: string, b: Record<string, unknown>) => send<{ import: ImportInfo; analysis: Analysis }>("PATCH", `/tarifarios/importaciones/${id}`, b),
    resolveRow: (id: string, row: number, b: Record<string, unknown>) => send<{ import: ImportInfo; analysis: Analysis }>("POST", `/tarifarios/importaciones/${id}/filas/${row}`, b),
    applyImport: (id: string, validFrom: string) => send<{ applied: number }>("POST", `/tarifarios/importaciones/${id}/aplicar`, { validFrom }),
    discardImport: (id: string) => send("POST", `/tarifarios/importaciones/${id}/descartar`, {}),
  };
}
/** Facturación client. */
export type FactApi = ReturnType<typeof factApi>;

/** Fase 7 — dashboard */
export type DashView = "todos" | "seguro" | "particular";
/** Dashboard totals. */
export type Dashboard = {
  vista: DashView; desde: string; hasta: string; encuentros: number; pacientes: number;
  totales: Record<"ingresosBrutosCents" | "facturadoArsCents" | "cobradoArsCents" | "pendienteArsCents" | "copagosCents" | "particularesCents" | "cobradoPacientesCents" | "notasCreditoCents" | "netoCents" | "comprobantesAceptadosCents" | "itbisCents", number>;
  cie10: { code: string; description: string; n: number }[];
  porArs: { arsId: string; encuentros: number; facturadoCents: number; cobradoCents: number; pendienteCents: number }[];
  serie: { fecha: string; arsCents: number; particularCents: number }[];
};
