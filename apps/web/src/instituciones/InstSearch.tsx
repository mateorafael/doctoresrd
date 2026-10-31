import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { CITIES_SEO } from "../seo/cities";
import { useSeo } from "../seo/useSeo";
import { instApi, instPath, KIND_LABEL, SERVICE_LABEL, type InstHit } from "./api";
import { institucionesEnabled } from "./flag";

export function InstHitList({ hits }: { hits: InstHit[] }) {
  return (
    <ul className="doctor-list" data-testid="inst-hits">
      {hits.map((i) => (
        <li key={i.id}>
          <Link to={instPath(i.id)} className="doctor-card card">
            <h3>{i.name}</h3>
            <p className="muted">{KIND_LABEL[i.kind] ?? i.kind} · {i.city}</p>
            {i.services.length ? <p className="small">{i.services.map((s) => SERVICE_LABEL[s] ?? s).join(" · ")}</p> : null}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Bloque dentro de "Buscar Médico": instituciones cuyo nombre coincide con la búsqueda. */
export function InstSearchHits({ q }: { q: string }) {
  const [hits, setHits] = useState<InstHit[]>([]);
  useEffect(() => {
    if (!institucionesEnabled() || q.trim().length < 3) return void setHits([]);
    let off = false;
    instApi.search({ q: q.trim() }).then((r) => !off && setHits(r.institutions.slice(0, 6))).catch(() => undefined);
    return () => { off = true; };
  }, [q]);
  if (!hits.length) return null;
  return <section aria-label="Clínicas y hospitales"><h2 className="section-title">Clínicas y hospitales</h2><InstHitList hits={hits} /></section>;
}

/** /clinicas, /clinicas/:ciudad, /hospitales/:ciudad — búsqueda por nombre, ciudad, ARS y servicio. */
export function InstSearchPage({ kind }: { kind?: "clinica" | "hospital" }) {
  const { ciudad } = useParams();
  const city = CITIES_SEO.find((c) => c.slug === ciudad);
  const [sp, setSp] = useSearchParams();
  const [form, setForm] = useState({ q: sp.get("q") ?? "", ciudad: sp.get("ciudad") ?? "", ars: sp.get("ars") ?? "", servicio: sp.get("servicio") ?? "" });
  const [hits, setHits] = useState<InstHit[] | null>(null);
  const key = `${kind}|${city?.name}|${sp}`;
  useEffect(() => {
    instApi.search({ q: sp.get("q") ?? "", ciudad: city?.name ?? sp.get("ciudad") ?? "", ars: sp.get("ars") ?? "", servicio: sp.get("servicio") ?? "", tipo: kind ?? "" }).then((r) => setHits(r.institutions)).catch(() => setHits([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const label = kind === "hospital" ? "Hospitales" : kind === "clinica" ? "Clínicas" : "Clínicas y hospitales";
  const title = city ? `${label} en ${city.name}` : label;
  useSeo({ title: `${title} | DoctoresRD`, description: city ? `${label} en ${city.name}: servicios, ARS aceptadas, horario y médicos que atienden.` : `Busque ${label.toLowerCase()} por nombre, ciudad, ARS y servicio.`, canonical: city ? `/${kind === "hospital" ? "hospitales" : "clinicas"}/${city.slug}` : "/clinicas", ...(city ? { geo: { placename: city.name, ...city.centers[0] } } : {}) });
  return (
    <div className="card">
      <h1>{title}</h1>
      {city ? <p className="muted">{city.blurb}</p> : null}
      <form onSubmit={(e) => { e.preventDefault(); setSp(Object.fromEntries(Object.entries(form).filter(([, v]) => v))); }} aria-label="Buscar institución">
        <input aria-label="Nombre" placeholder="Nombre" value={form.q} onChange={(e) => setForm({ ...form, q: e.target.value })} />
        {!city ? <input aria-label="Ciudad" placeholder="Ciudad" value={form.ciudad} onChange={(e) => setForm({ ...form, ciudad: e.target.value })} /> : null}
        <input aria-label="ARS" placeholder="ARS" value={form.ars} onChange={(e) => setForm({ ...form, ars: e.target.value })} />
        <select aria-label="Servicio" value={form.servicio} onChange={(e) => setForm({ ...form, servicio: e.target.value })}>
          <option value="">Todos los servicios</option>
          {Object.entries(SERVICE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <button className="btn btn-primary" type="submit">Buscar</button>
      </form>
      {hits === null ? <p aria-busy="true">Cargando…</p> : hits.length ? <InstHitList hits={hits} /> : <p className="muted">No encontramos instituciones con esos criterios.</p>}
      <p className="small">{CITIES_SEO.map((c) => <Link key={c.slug} to={`/clinicas/${c.slug}`} style={{ marginRight: 8 }}>Clínicas en {c.name}</Link>)}</p>
    </div>
  );
}
