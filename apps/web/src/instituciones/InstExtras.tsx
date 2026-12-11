/**
 * Institution announcements and reviews.
 */
import { useCallback, useEffect, useState } from "react";
import { getAccountToken } from "../auth/accountSession";
import { getAdminToken } from "../auth/adminSession";
import { errMsg, instApi, stars, type InstAnnouncement, type InstReviews } from "./api";

/** Announcements list (remove button for staff). */
export function InstAnnouncementsView({ rows, onRemove }: { rows: InstAnnouncement[]; onRemove?: (id: string) => void }) {
  if (!rows.length) return null;
  return <ul className="inst-announcements" data-testid="inst-announcements">{rows.map((a) => <li key={a.id}><strong>{a.title}</strong><p style={{ whiteSpace: "pre-wrap" }}>{a.body}</p>{onRemove ? <button className="btn btn-small" type="button" onClick={() => onRemove(a.id)}>Eliminar</button> : null}</li>)}</ul>;
}
/** Portal: anuncios de la institución (permiso inst.profile.edit). */
export function InstAnnouncementsEditor() {
  const [rows, setRows] = useState<InstAnnouncement[]>([]);
  const [title, setTitle] = useState(""); const [body, setBody] = useState(""); const [exp, setExp] = useState(""); const [msg, setMsg] = useState("");
  const load = () => instApi.announcements().then((r) => setRows(r.announcements)).catch(() => undefined);
  useEffect(() => { load(); }, []);
  const run = (p: Promise<unknown>, m: string) => p.then(() => { setMsg(m); load(); }).catch((e) => setMsg(errMsg(e)));
  return (
    <section className="card" aria-label="Anuncios"><h2>Anuncios</h2>
      {msg ? <p role="status">{msg}</p> : null}
      <form onSubmit={(e) => { e.preventDefault(); run(instApi.addAnnouncement({ title, body, ...(exp ? { expiresAt: new Date(`${exp}T23:59:59`).toISOString() } : {}) }), "Anuncio publicado."); setTitle(""); setBody(""); }}>
        <label>Título <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} required /></label>
        <label>Texto <textarea value={body} maxLength={2000} onChange={(e) => setBody(e.target.value)} required /></label>
        <label>Vence (opcional) <input type="date" value={exp} onChange={(e) => setExp(e.target.value)} /></label>
        <button className="btn" type="submit">Publicar</button>
      </form>
      <InstAnnouncementsView rows={rows} onRemove={(id) => window.confirm("¿Eliminar este anuncio?") && run(instApi.removeAnnouncement(id), "Anuncio eliminado.")} />
    </section>
  );
}

/** Reviews summary and list. */
export function InstReviewsView({ r }: { r: InstReviews }) {
  return (
    <div data-testid="inst-reviews">
      <h2>Reseñas de la institución</h2>
      <p className="muted">Opiniones sobre la institución (instalaciones, trato, tiempos). Las reseñas de cada médico están en su perfil.</p>
      {r.count ? <p><strong>{r.average}</strong> / 5 · {r.count} {r.count === 1 ? "reseña" : "reseñas"}</p> : <p className="muted">Aún no tiene reseñas.</p>}
      <ul>{r.reviews.map((x) => <li key={x.id}><span aria-label={`${x.rating} de 5`}>{stars(x.rating)}</span>{x.comment ? ` — ${x.comment}` : ""}</li>)}</ul>
    </div>
  );
}
/** Página pública: anuncios vigentes, reseñas y formulario para pacientes elegibles. */
export function InstPublicExtras({ id }: { id: string }) {
  const [ann, setAnn] = useState<InstAnnouncement[]>([]);
  const [rev, setRev] = useState<InstReviews | null>(null);
  const [can, setCan] = useState(false);
  const [rating, setRating] = useState(5); const [comment, setComment] = useState(""); const [msg, setMsg] = useState("");
  const token = getAccountToken("patient");
  const load = useCallback(() => instApi.publicReviews(id).then(setRev).catch(() => undefined), [id]);
  useEffect(() => {
    instApi.publicAnnouncements(id).then((r) => setAnn(r.announcements)).catch(() => undefined);
    load();
    if (token) instApi.canReview(id, token).then((r) => { setCan(r.eligible); if (r.mine) { setRating(r.mine.rating); setComment(r.mine.comment ?? ""); } }).catch(() => undefined);
  }, [id, load, token]);
  return (
    <section className="card">
      {ann.length ? <><h2>Anuncios</h2><InstAnnouncementsView rows={ann} /></> : null}
      {rev ? <InstReviewsView r={rev} /> : null}
      {token && can ? (
        <form onSubmit={(e) => { e.preventDefault(); instApi.saveReview(id, token, rating, comment).then(() => { setMsg("Gracias por su reseña."); load(); }).catch((e2) => setMsg(errMsg(e2))); }}>
          <label>Calificación <select value={rating} onChange={(e) => setRating(Number(e.target.value))}>{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{stars(n)}</option>)}</select></label>
          <label>Comentario (opcional) <textarea value={comment} maxLength={1000} onChange={(e) => setComment(e.target.value)} /></label>
          <button className="btn" type="submit">Enviar reseña</button>
          {msg ? <p role="status">{msg}</p> : null}
        </form>
      ) : null}
    </section>
  );
}

/** Admin DoctoresRD: moderar reseñas de instituciones. */
export function AdminInstReviews() {
  const token = getAdminToken();
  const [status, setStatus] = useState("publicada");
  const [rows, setRows] = useState<{ id: string; institutionId: string; rating: number; comment: string | null }[]>([]);
  const [err, setErr] = useState("");
  const load = () => { if (token) instApi.adminReviews(token, status).then((r) => setRows(r.reviews)).catch((e) => setErr(errMsg(e))); };
  useEffect(load, [token, status]);
  if (!token) return null;
  return (
    <section><h2>Reseñas de instituciones</h2>
      <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="publicada">Publicadas</option><option value="oculta">Ocultas</option></select>
      {err ? <p role="alert">{err}</p> : null}
      <ul>{rows.map((r) => <li key={r.id}>{stars(r.rating)} {r.comment ?? ""} <span className="muted">({r.institutionId})</span> <button type="button" className="btn btn-secondary btn-small" onClick={() => instApi.adminModerate(token, r.id, status === "publicada" ? "ocultar" : "publicar").then(load).catch((e) => setErr(errMsg(e)))}>{status === "publicada" ? "Ocultar" : "Publicar"}</button></li>)}</ul>
    </section>
  );
}
