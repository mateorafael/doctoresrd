/**
 * Doctor card on landing pages.
 */
import { Link } from "react-router-dom";
import { specialistLabel, type SeoDoctor } from "./content";
import { doctorPath } from "./site";

/** Doctor card for the public SEO pages (links to the canonical /doctores/… URL). */
export function SeoDoctorCard({ d }: { d: SeoDoctor }) {
  const label = specialistLabel(d);
  return (
    <article className="doctor-card card seo-doctor-card">
      <div className="doctor-card-top">
        <div className="avatar" aria-hidden>
          {d.photoUrl ? (
            <img src={d.photoUrl} alt="" width={80} height={80} loading="lazy" decoding="async" />
          ) : (
            d.name.replace(/^(Dra?\.?\s+)/i, "").charAt(0)
          )}
        </div>
        <div className="doctor-card-text">
          <h3>
            <Link to={doctorPath(d)}>{d.name}</Link>
          </h3>
          <p className="muted">
            {label.charAt(0).toUpperCase() + label.slice(1)}
            {d.subspecialtyNameEs ? ` · ${d.subspecialtyNameEs}` : ""}
          </p>
          {d.locationLabel ? <p className="muted">{d.locationLabel}</p> : null}
          {(d.ratingsCount ?? 0) > 0 ? (
            <p className="muted small">
              {d.ratingsCount} {d.ratingsCount === 1 ? "reseña" : "reseñas"}
            </p>
          ) : null}
          <p className="seo-doctor-card__actions">
            <Link to={doctorPath(d)} className="btn btn-secondary btn-small">
              Ver perfil
            </Link>
            <Link to={`/doctors/${encodeURIComponent(d.id)}/book`} className="btn btn-primary btn-small" rel="nofollow">
              Reservar cita
            </Link>
          </p>
        </div>
      </div>
    </article>
  );
}
