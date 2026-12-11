/**
 * Institution public profile editor.
 */
import { useEffect, useState } from "react";
import { DAY_NAMES, errMsg, instApi, SERVICE_LABEL } from "./api";

/** Editor del perfil público (descripción, horario, fotos por URL https, servicios, ARS en texto libre, mapa de sedes). */
export function InstProfileEditor() {
  const [f, setF] = useState({ description: "", photos: "", insurers: "", services: [] as string[], allDay: false, hours: {} as Record<string, { open: string; close: string }> });
  const [sites, setSites] = useState<{ id: string; name: string; lat: number | null; lng: number | null }[]>([]);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    instApi.profile().then(({ institution: i }) => {
      const h = (i.hours ?? {}) as Record<string, { open: string; close: string }>;
      setF({ description: i.description ?? "", photos: (i.photos ?? []).join("\n"), insurers: (i.insurers ?? []).join("\n"), services: i.services ?? [], allDay: !!(h as Record<string, unknown>)["24h"], hours: (h as Record<string, unknown>)["24h"] ? {} : h });
      setSites(i.sites ?? []);
    }).catch(() => undefined);
  }, []);
  const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const hours = f.allDay ? { "24h": true } : Object.fromEntries(Object.entries(f.hours).filter(([, v]) => v.open && v.close));
    instApi.savePublicProfile({ description: f.description, photos: lines(f.photos), insurers: lines(f.insurers), services: f.services, hours: Object.keys(hours).length ? hours : null })
      .then(() => setMsg("Perfil público guardado.")).catch((x) => setMsg(errMsg(x)));
  };
  const setDay = (d: string, k: "open" | "close", v: string) => setF({ ...f, hours: { ...f.hours, [d]: { open: f.hours[d]?.open ?? "", close: f.hours[d]?.close ?? "", [k]: v } } });
  return (
    <section className="card" aria-label="Perfil público">
      <h2>Perfil público</h2>
      {msg ? <p role="status">{msg}</p> : null}
      <form onSubmit={save}>
        <label>Descripción <textarea maxLength={2000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
        <fieldset><legend>Servicios</legend>{Object.entries(SERVICE_LABEL).map(([k, v]) => <label key={k}><input type="checkbox" checked={f.services.includes(k)} onChange={() => setF({ ...f, services: f.services.includes(k) ? f.services.filter((x) => x !== k) : [...f.services, k] })} /> {v}</label>)}</fieldset>
        <label>ARS aceptadas (una por línea) <textarea value={f.insurers} onChange={(e) => setF({ ...f, insurers: e.target.value })} /></label>
        <label>Fotos (URLs https, una por línea) <textarea value={f.photos} onChange={(e) => setF({ ...f, photos: e.target.value })} /></label>
        <fieldset><legend>Horario</legend>
          <label><input type="checkbox" checked={f.allDay} onChange={(e) => setF({ ...f, allDay: e.target.checked })} /> Abierto 24 horas</label>
          {!f.allDay ? DAY_NAMES.map((n, i) => <div key={n}>{n} <input type="time" aria-label={`${n} apertura`} value={f.hours[i]?.open ?? ""} onChange={(e) => setDay(String(i), "open", e.target.value)} /> <input type="time" aria-label={`${n} cierre`} value={f.hours[i]?.close ?? ""} onChange={(e) => setDay(String(i), "close", e.target.value)} /></div>) : null}
        </fieldset>
        <button className="btn btn-primary" type="submit">Guardar</button>
      </form>
      {sites.length ? <><h3>Ubicación de sedes (mapa)</h3>{sites.map((s) => <SiteLoc key={s.id} s={s} onMsg={setMsg} />)}</> : null}
    </section>
  );
}
/** Map location of one site. */
function SiteLoc({ s, onMsg }: { s: { id: string; name: string; lat: number | null; lng: number | null }; onMsg: (m: string) => void }) {
  const [lat, setLat] = useState(s.lat?.toString() ?? ""), [lng, setLng] = useState(s.lng?.toString() ?? "");
  return (
    <form onSubmit={(e) => { e.preventDefault(); instApi.setSiteLocation(s.id, lat ? Number(lat) : null, lng ? Number(lng) : null).then(() => onMsg("Ubicación guardada.")).catch((x) => onMsg(errMsg(x))); }}>
      {s.name} <input aria-label={`Latitud ${s.name}`} inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} /> <input aria-label={`Longitud ${s.name}`} inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} /> <button className="btn btn-small" type="submit">Guardar</button>
    </form>
  );
}
