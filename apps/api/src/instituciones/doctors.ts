/** Lectura de médicos desde la caché en memoria (fuente de verdad en producción, single-instance). */
import { doctors } from "../data/fake";

type Doc = { id: string; name: string; specialtyId: string; specialtyName: string; specialtyNameEs?: string; photoUrl?: string; locationLabel?: string; hidden?: boolean; active?: boolean; verificationStatus?: string; exequaturNumber?: string };
/** All doctors in the directory. */
const all = () => doctors as unknown as Doc[];
/** Active doctor not hidden from public search. */
export const isListedDoctor = (d: Doc | undefined): d is Doc => !!d && d.active !== false && !d.hidden;
/** Doctor by id. */
export const findDoctor = (id: string) => all().find((d) => d.id === id);
/** Public card of a doctor. */
export const doctorCard = (d: Doc) => ({ id: d.id, name: d.name, specialtyId: d.specialtyId, specialtyName: d.specialtyNameEs ?? d.specialtyName, photoUrl: d.photoUrl ?? null, locationLabel: d.locationLabel ?? null });
/** Lowercase without accents, for search. */
const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** Búsqueda por nombre o por exequátur exacto; solo médicos activos y visibles. */
export function searchDoctors(q: { name?: string; exequatur?: string }, limit = 20) {
  const ex = (q.exequatur ?? "").replace(/\s/g, "");
  const n = norm((q.name ?? "").trim());
  if (!ex && n.length < 3) return [];
  return all().filter((d) => isListedDoctor(d) && (ex ? (d.exequaturNumber ?? "").replace(/\s/g, "") === ex : norm(d.name).includes(n))).slice(0, limit).map(doctorCard);
}
