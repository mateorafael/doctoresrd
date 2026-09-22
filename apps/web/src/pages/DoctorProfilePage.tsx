import { useCallback, useEffect, useState, type FormEvent } from "react";
import { hrefForUrl } from "../utils/urls";
import { Link, useParams } from "react-router-dom";
import { api, ApiError } from "../api/client";
import { StatusMessage } from "../components/StatusMessage";
import { StarRating } from "../components/StarRating";
import { useI18n } from "../i18n/context";
import type { DictKey } from "../i18n/dict";
import type { DoctorProfile, Review, Specialty } from "../types";
import { formatTime } from "../utils/formatTime";
import { doctorSpecialtyLine } from "../utils/specialtyLabels";

const DAY_KEYS: DictKey[] = [
  "daySun",
  "dayMon",
  "dayTue",
  "dayWed",
  "dayThu",
  "dayFri",
  "daySat",
];

function mapsUrl(lat: number, lng: number, address: string): string {
  const q = encodeURIComponent(`${address} @${lat},${lng}`);
  return `https://www.google.com/maps/search/?api=1&query=${q}`;
}

function mapsEmbedUrl(lat: number, lng: number, address: string): string {
  const key = import.meta.env.VITE_GOOGLE_MAPS_EMBED_KEY as string | undefined;
  if (key) {
    return `https://www.google.com/maps/embed/v1/place?key=${key}&q=${encodeURIComponent(
      `${lat},${lng}`
    )}`;
  }
  // Keyless iframe fallback via search query
  return `https://maps.google.com/maps?q=${encodeURIComponent(
    `${address} ${lat},${lng}`
  )}&z=15&output=embed`;
}

export function DoctorProfilePage() {
  const { id = "" } = useParams();
  const { t, lang } = useI18n();
  const [specialties, setSpecialties] = useState<Specialty[]>([]);
  const [doctor, setDoctor] = useState<DoctorProfile | null>(null);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [reviewName, setReviewName] = useState("");
  const [reviewStars, setReviewStars] = useState(5);
  const [reviewComment, setReviewComment] = useState("");
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewMsg, setReviewMsg] = useState<string | null>(null);
  const [reviewErr, setReviewErr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getSpecialties()
      .then((specs) => {
        if (!cancelled) setSpecialties(specs);
      })
      .catch(() => {
        /* catalog fallback optional */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const [doc, revs] = await Promise.all([
        api.getDoctor(id),
        api.getReviews(id),
      ]);
      setDoctor(doc);
      setReviews(revs);
    } catch (e) {
      setDoctor(null);
      setError(e instanceof ApiError ? e.message : t("errorGeneric"));
    } finally {
      setLoading(false);
    }
  }, [id, t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onReview(e: FormEvent) {
    e.preventDefault();
    if (!id) return;
    setReviewBusy(true);
    setReviewErr(null);
    setReviewMsg(null);
    try {
      const rev = await api.createReview({
        doctorId: id,
        stars: reviewStars,
        comment: reviewComment,
        patientDisplayName: reviewName,
      });
      setReviews((prev) => [rev, ...prev]);
      setReviewMsg(t("reviewThanks"));
      setReviewComment("");
      setReviewName("");
      setReviewStars(5);
    } catch (err) {
      setReviewErr(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setReviewBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="page">
        <StatusMessage kind="loading">{t("loading")}</StatusMessage>
      </div>
    );
  }

  if (error || !doctor) {
    return (
      <div className="page">
        <StatusMessage kind="error" onRetry={() => void load()} retryLabel={t("retry")}>
          {error ?? t("errorGeneric")}
        </StatusMessage>
        <Link to="/" className="btn btn-secondary">
          {t("back")}
        </Link>
      </div>
    );
  }

  return (
    <div className="page">
      <p>
        <Link to="/">{t("back")}</Link>
      </p>

      <header className="profile-header card">
        <div className="avatar avatar-lg" aria-hidden>
          {doctor.photoUrl ? (
            <img src={doctor.photoUrl} alt="" />
          ) : (
            doctor.name.charAt(0)
          )}
        </div>
        <div>
          <h1>
            {doctor.name}
            {doctor.isBoosted && (
              <span className="badge badge-boost">{t("boosted")}</span>
            )}
          </h1>
          <p className="muted">
            {doctorSpecialtyLine(doctor, lang, specialties)}
          </p>
          <p className="muted">{doctor.city}</p>
          <p className="rating-line">
            <StarRating value={doctor.ratingsAvg} size="md" />
            <span>
              {doctor.ratingsAvg.toFixed(1)} ({doctor.ratingsCount} {t("reviews")})
            </span>
          </p>
          {doctor.bio && <p>{doctor.bio}</p>}
          {(doctor.websiteUrl || doctor.publicationsUrl || doctor.instagramUrl) && (
            <ul className="profile-links">
              {hrefForUrl(doctor.websiteUrl) && (
                <li>
                  <a
                    href={hrefForUrl(doctor.websiteUrl)!}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t("labelWebsite")}
                  </a>
                </li>
              )}
              {hrefForUrl(doctor.publicationsUrl) && (
                <li>
                  <a
                    href={hrefForUrl(doctor.publicationsUrl)!}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t("labelPublications")}
                  </a>
                </li>
              )}
              {hrefForUrl(doctor.instagramUrl) && (
                <li>
                  <a
                    href={hrefForUrl(doctor.instagramUrl)!}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t("labelInstagram")}
                  </a>
                </li>
              )}
            </ul>
          )}
          <Link to={`/doctors/${doctor.id}/book`} className="btn btn-primary">
            {t("bookCta")}
          </Link>
        </div>
      </header>

      <div className="profile-grid">
        <section className="card">
          <h2>{t("education")}</h2>
          {doctor.education?.length ? (
            <ul>
              {doctor.education.map((ed) => (
                <li key={ed}>{ed}</li>
              ))}
            </ul>
          ) : (
            <p className="muted">—</p>
          )}
          <h2>{t("languages")}</h2>
          <p>{doctor.languages?.join(", ") || "—"}</p>
        </section>

        <section className="card">
          <h2>{t("locations")}</h2>
          {doctor.locations.map((loc) => (
            <article key={loc.id} className="location-block">
              <h3>{loc.name}</h3>
              <p>
                {loc.address}, {loc.city}
              </p>
              {loc.phone && <p className="muted">{loc.phone}</p>}
              <a
                href={mapsUrl(loc.lat, loc.lng, `${loc.address}, ${loc.city}`)}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("openMaps")}
              </a>
              <div className="map-embed">
                <iframe
                  title={`Map ${loc.name}`}
                  src={mapsEmbedUrl(loc.lat, loc.lng, `${loc.address}, ${loc.city}`)}
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                  allowFullScreen
                />
              </div>
              <h4>{t("hours")}</h4>
              <ul className="hours-list">
                {doctor.hours
                  .filter((h) => h.locationId === loc.id)
                  .map((h) => (
                    <li key={`${h.locationId}-${h.dayOfWeek}`}>
                      {t(DAY_KEYS[h.dayOfWeek])}: {formatTime(h.openTime, lang)}–{formatTime(h.closeTime, lang)}
                    </li>
                  ))}
              </ul>
            </article>
          ))}
        </section>
      </div>

      <section className="card">
        <h2>{t("reviewsTitle")}</h2>
        {reviews.length === 0 ? (
          <StatusMessage kind="empty">{t("noResults")}</StatusMessage>
        ) : (
          <ul className="review-list">
            {reviews.map((r) => (
              <li key={r.id}>
                <div className="review-head">
                  <strong>{r.patientDisplayName}</strong>
                  <StarRating value={r.stars} />
                </div>
                <p>{r.comment}</p>
                <p className="muted small">
                  {new Date(r.createdAt).toLocaleDateString()}
                </p>
              </li>
            ))}
          </ul>
        )}

        <h3>{t("leaveReview")}</h3>
        <form className="stack-form" onSubmit={onReview}>
          <label>
            {t("yourName")}
            <input
              required
              value={reviewName}
              onChange={(e) => setReviewName(e.target.value)}
            />
          </label>
          <label>
            {t("stars")}
            <select
              value={reviewStars}
              onChange={(e) => setReviewStars(Number(e.target.value))}
            >
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("comment")}
            <textarea
              required
              rows={3}
              value={reviewComment}
              onChange={(e) => setReviewComment(e.target.value)}
            />
          </label>
          {reviewErr && (
            <StatusMessage kind="error">{reviewErr}</StatusMessage>
          )}
          {reviewMsg && (
            <StatusMessage kind="success">{reviewMsg}</StatusMessage>
          )}
          <button type="submit" className="btn btn-primary" disabled={reviewBusy}>
            {reviewBusy ? t("loading") : t("submitReview")}
          </button>
        </form>
      </section>
    </div>
  );
}
