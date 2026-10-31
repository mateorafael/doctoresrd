/** Facturación — API client (owner at /facturacion, staff at /auxiliares/portal/facturacion) + pure helpers. */
import { request, requestBlob } from "../api/client";
import { ownerToken } from "../auxiliares/api";

export type Entity = { id: string; type: "doctor" | "pharmacy" | "laboratory"; name: string; rnc: string | null; cedula: string | null; licenseNumber: string | null; address: string | null; phone: string | null; hasLogo: boolean; hasStamp: boolean; settings: Record<string, unknown>; active: boolean };
export type Line = { id: string; position: number; kind: string; description: string; quantity: number; quantityRecorded: boolean; serviceId: string | null };
export type Encounter = {
  id: string; number: number; patientId: string; patientName: string | null; professionalId: string; serviceDate: string; type: string; status: string;
  dxPrimary: string | null; dxSecondary: string[]; arsId: string | null; plan: string | null; authorizationStatus: string; authorizationNumber: string | null; notes: string[]; backfilled: boolean; lines: Line[];
};
export type Ars = { id: string; name: string; providerCode: string | null };

export const PENDING = "pendiente de configurar";
export const TYPE_LABEL: Record<string, string> = { consulta: "Consulta", procedimiento: "Procedimiento", laboratorio: "Laboratorio", farmacia: "Farmacia", otro: "Otro" };
export const STATUS_LABEL: Record<string, string> = {
  sin_facturar: "Sin facturar", confirmado: "Confirmado", enviado_ars: "Enviado a ARS", pagado_parcial: "Pagado parcial", pagado: "Pagado", glosado: "Glosado", anulado: "Anulado",
};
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
export const dateDr = (iso: string) => new Date(iso).toLocaleDateString("es-DO", { timeZone: "America/Santo_Domingo", year: "numeric", month: "2-digit", day: "2-digit" });

export type FactKind = "owner" | "staff";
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
    encounter: (id: string) => get<{ encounter: Encounter; insurances: unknown[] }>(`/encuentros/${encodeURIComponent(id)}`),
  };
}
export type FactApi = ReturnType<typeof factApi>;
