/**
 * Public institution search.
 */
import { useEffect, useState } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { CITIES_SEO } from "../seo/cities";
import { useSeo } from "../seo/useSeo";
import { instApi, instPath, KIND_LABEL, SERVICE_LABEL, type InstHit } from "./api";
import { institucionesEnabled } from "./flag";

/** Search results. */
function InstHitList({ hits }: { hits: InstHit[] }) {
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

/** Búsqueda de clínicas y hospitales (formulario + resultados). Se usa dentro de la búsqueda principal y en las páginas SEO por ciudad. */
export function InstSearchPanel({ kind, cityName, onActiveChange }: { kind?: "clinica" | "hospital"; cityName?: string; onActiveChange?: (active: boolean) => void }) {
  const [sp, setSp] = useSearchParams();
  const [form, setForm] = useState({ q: sp.get("q") ?? "", ciudad: sp.get("ciudad") ?? "", ars: sp.get("ars") ?? "", servicio: sp.get("servicio") ?? "", tipo: sp.get("tipo") ?? "" });
  const [hits, setHits] = useState<InstHit[] | null>(null);
  const [submitted, setSubmitted] = useState(0);
  const hasParams = ["q", "ciudad", "ars", "servicio", "tipo"].some((k) => (sp.get(k) ?? "").trim());
  // Sin resultados hasta que alguien busque: formulario enviado, URL con filtros o página SEO de ciudad.
  const active = Boolean(cityName || kind || hasParams || submitted);
  const key = `${kind}|${cityName}|${sp}|${submitted}`;
  useEffect(() => { onActiveChange?.(active); }, [active, onActiveChange]);
  useEffect(() => {
    if (!active) return void setHits(null);
    let off = false;
    setHits(null);
    instApi.search({ q: sp.get("q") ?? "", ciudad: cityName ?? sp.get("ciudad") ?? "", ars: sp.get("ars") ?? "", servicio: sp.get("servicio") ?? "", tipo: kind ?? sp.get("tipo") ?? "" }).then((r) => !off && setHits(r.institutions)).catch(() => !off && setHits([]));
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const submit = () => {
    const next: Record<string, string> = {};
    const buscar = sp.get("buscar");
    if (buscar) next.buscar = buscar;
    for (const [k, v] of Object.entries(form)) if (v.trim()) next[k] = v.trim();
    setSp(next);
    setSubmitted((n) => n + 1);
  };
  const clear = () => { setSubmitted(0); setForm({ q: "", ciudad: "", ars: "", servicio: "", tipo: "" }); setSp(sp.get("buscar") ? { buscar: sp.get("buscar")! } : {}); };
  return (
    <>
      <form className="filters card" data-testid="inst-search-form" onSubmit={(e) => { e.preventDefault(); submit(); }} aria-label="Buscar clínica u hospital">
        <div className="filter-grid">
          <label>Nombre<input type="text" placeholder="Nombre de la clínica u hospital" value={form.q} onChange={(e) => setForm({ ...form, q: e.target.value })} /></label>
          {!cityName ? <label>Ciudad<select value={form.ciudad} onChange={(e) => setForm({ ...form, ciudad: e.target.value })}><option value="">Todas las ciudades</option>{CITIES_SEO.map((c) => <option key={c.slug} value={c.name}>{c.name}</option>)}</select></label> : null}
          {!kind ? <label>Tipo<select value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value })}><option value="">Clínicas y hospitales</option><option value="clinica">Clínicas</option><option value="hospital">Hospitales</option></select></label> : null}
          <label>Servicio<select value={form.servicio} onChange={(e) => setForm({ ...form, servicio: e.target.value })}><option value="">Todos los servicios</option>{Object.entries(SERVICE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>ARS<input type="text" placeholder="Ej.: Senasa, Humano" value={form.ars} onChange={(e) => setForm({ ...form, ars: e.target.value })} /></label>
        </div>
        <div className="filter-actions">
          <button className="btn btn-primary" type="submit">Buscar</button>
          <button className="btn btn-secondary" type="button" onClick={clear}>Limpiar</button>
        </div>
      </form>
      {active ? <section aria-live="polite" className="search-results" aria-label="Clínicas y hospitales">
        <h2 className="section-title">Clínicas y hospitales</h2>
        {hits === null ? <p aria-busy="true">Cargando…</p> : hits.length ? <InstHitList hits={hits} /> : <p className="muted">No encontramos instituciones con esos criterios.</p>}
      </section> : null}
    </>
  );
}

/** /clinicas/:ciudad, /hospitales/:ciudad — páginas SEO por ciudad (enlazadas desde los resultados). */
export function InstSearchPage({ kind }: { kind?: "clinica" | "hospital" }) {
  const { ciudad } = useParams();
  const city = CITIES_SEO.find((c) => c.slug === ciudad);
  const label = kind === "hospital" ? "Hospitales" : kind === "clinica" ? "Clínicas" : "Clínicas y hospitales";
  const title = city ? `${label} en ${city.name}` : label;
  useSeo({ title: `${title} | DoctoresRD`, description: city ? `${label} en ${city.name}: servicios, ARS aceptadas, horario y médicos que atienden.` : `Busque ${label.toLowerCase()} por nombre, ciudad, ARS y servicio.`, canonical: city ? `/${kind === "hospital" ? "hospitales" : "clinicas"}/${city.slug}` : "/clinicas", ...(city ? { geo: { placename: city.name, ...city.centers[0] } } : {}) });
  return (
    <div className="page home-page">
      <h1>{title}</h1>
      {city ? <p className="muted">{city.blurb}</p> : null}
      <p className="small"><Link to="/?buscar=doctores">Buscar doctores</Link> · <Link to="/?buscar=clinicas">Buscar en todas las ciudades</Link></p>
      <InstSearchPanel kind={kind} cityName={city?.name} />
    </div>
  );
}

/** /clinicas → búsqueda unificada en la portada, pestaña "Clínicas y hospitales" (conserva filtros). */
export function ClinicasRedirect() {
  const [sp] = useSearchParams();
  const next = new URLSearchParams(sp);
  next.set("buscar", "clinicas");
  return <Navigate to={`/?${next}`} replace />;
}
