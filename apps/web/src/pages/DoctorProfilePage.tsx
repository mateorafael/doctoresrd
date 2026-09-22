import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { api, ApiError } from "../api/client";
import { StatusMessage } from "../components/StatusMessage";
import { StarRating } from "../components/StarRating";
import { useI18n } from "../i18n/context";
import type { DictKey } from "../i18n/dict";
import type { DoctorProfile, PracticeLocation, Review, Slot, Specialty } from "../types";
import { formatTime } from "../utils/formatTime";
import { mapsEmbedUrl, mapsSearchUrl } from "../utils/maps";
import { doctorSpecialtyLine } from "../utils/specialtyLabels";
import { hrefForUrl } from "../utils/urls";

const DAY_KEYS: DictKey[] = [
  "daySun",
  "dayMon",
  "dayTue",
  "dayWed",
  "dayThu",
  "dayFri",
  "daySat",
];

type Tab = "highlights" | "about" | "location" | "reviews";

function isSlotOpen(s: Slot): boolean {
  if (s.status) return s.status === "open";
  return s.available !== false;
}

export function DoctorProfilePage() {
  const { id = "" } = useParams();
  const { t, lang } = useI18n();
  const [specialties, setSpecialties] = useState<Specialty[]>([]);
  const [doctor, setDoctor] = useState<DoctorProfile | null>(null);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("highlights");
  const [activeLocId, setActiveLocId] = useState("");

  const [reviewName, setReviewName] = useState("");
  const [reviewStars, setReviewStars] = useState(5);
  const [reviewComment, setReviewComment] = useState("");
  const [reviewTags, setReviewTags] = useState<string[]>([]);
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
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const [doc, revs, slotList] = await Promise.all([
        api.getDoctor(id),
        api.getReviews(id),
        api.getSlots(id).catch(() => [] as Slot[]),
      ]);
      setDoctor(doc);
      setReviews(revs);
      setSlots(slotList);
      setActiveLocId((prev) => prev || doc.locations[0]?.id || "");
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

  const activeLoc: PracticeLocation | undefined = useMemo(() => {
    if (!doctor) return undefined;
    return doctor.locations.find((l) => l.id === activeLocId) ?? doctor.locations[0];
  }, [doctor, activeLocId]);

  const openSlots = useMemo(() => {
    const list = slots.filter(isSlotOpen);
    if (!activeLocId) return list.slice(0, 8);
    return list.filter((s) => s.locationId === activeLocId).slice(0, 8);
  }, [slots, activeLocId]);

  const highlights = useMemo(() => {
    if (!doctor) return [] as { key: string; title: string; desc: string; icon: string }[];
    const items: { key: string; title: string; desc: string; icon: string }[] = [];
    if (doctor.ratingsCount >= 10 && doctor.ratingsAvg >= 4.5) {
      items.push({ key: "rated", title: t("highlyRated"), desc: t("highlyRatedDesc"), icon: "★" });
    }
    const punctual = reviews.filter((r) => (r.tags ?? []).includes("puntualidad")).length;
    if (punctual >= 3) {
      items.push({ key: "punctual", title: t("goodWait"), desc: t("goodWaitDesc"), icon: "⏱" });
    }
    if (doctor.licenseVerifiedUntil && new Date(doctor.licenseVerifiedUntil) > new Date()) {
      items.push({ key: "verified", title: t("verifiedProfile"), desc: t("verifiedDesc"), icon: "✓" });
    }
    return items;
  }, [doctor, reviews, t]);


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
        tags: reviewTags,
      });
      setReviews((prev) => [rev, ...prev]);
      setReviewMsg(t("reviewThanks"));
      setReviewComment("");
      setReviewName("");
      setReviewStars(5);
      setReviewTags([]);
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

  const website = hrefForUrl(doctor.websiteUrl);
  const publications = hrefForUrl(doctor.publicationsUrl);
  const instagram = hrefForUrl(doctor.instagramUrl);
  const snippet = reviews[0];
  const embedSrc = activeLoc ? mapsEmbedUrl(activeLoc) : "";
  const mapsHref = activeLoc ? mapsSearchUrl(activeLoc) : "";

  return (
    <div className="page profile-page">
      <p className="back-link">
        <Link to="/">{t("back")}</Link>
      </p>

      <div className="profile-layout">
        <div className="profile-main">
          <header className="profile-header-block card">
            <div className="profile-header-row">
              <div className="profile-avatar-lg">
                {doctor.photoUrl ? (
                  <img src={doctor.photoUrl} alt={doctor.name} />
                ) : (
                  <span aria-hidden>{doctor.name.charAt(0)}</span>
                )}
              </div>
              <div className="profile-header-text">
                <h1>
                  {doctor.name}
                  {doctor.isBoosted ? (
                    <span className="badge badge-boost">{t("boosted")}</span>
                  ) : null}
                </h1>
                <p className="profile-specialty">
                  {doctorSpecialtyLine(doctor, lang, specialties)}
                </p>
                {activeLoc ? (
                  <p className="profile-address muted">
                    {activeLoc.address}, {activeLoc.city}
                  </p>
                ) : (
                  <p className="muted">{doctor.city}</p>
                )}
                {(website || publications || instagram) && (
                  <ul className="profile-links">
                    {website ? (
                      <li>
                        <a href={website} target="_blank" rel="noopener noreferrer">
                          {t("labelWebsite")}
                        </a>
                      </li>
                    ) : null}
                    {publications ? (
                      <li>
                        <a href={publications} target="_blank" rel="noopener noreferrer">
                          {t("labelPublications")}
                        </a>
                      </li>
                    ) : null}
                    {instagram ? (
                      <li>
                        <a href={instagram} target="_blank" rel="noopener noreferrer">
                          {t("labelInstagram")}
                        </a>
                      </li>
                    ) : null}
                  </ul>
                )}
              </div>
            </div>

            <div className="ratings-summary">
              <div className="ratings-score">
                <div className="ratings-number">{doctor.ratingsAvg.toFixed(2)}</div>
                <StarRating value={doctor.ratingsAvg} size="md" />
                <div className="muted small">
                  {doctor.ratingsCount} {t("reviews")}
                </div>
              </div>
              <div className="ratings-snippet">
                {snippet ? (
                  <>
                    <p className="snippet-quote">“{snippet.comment}”</p>
                    <p className="muted small">— {snippet.patientDisplayName}</p>
                  </>
                ) : (
                  <p className="muted">{t("noResults")}</p>
                )}
                <button type="button" className="linkish" onClick={() => setTab("reviews")}>
                  {t("seeAllReviews")}
                </button>
              </div>
            </div>
          </header>

          <div className="profile-tabs" role="tablist">
            {(
              [
                ["highlights", "highlights"],
                ["about", "aboutTab"],
                ["location", "locationTab"],
                ["reviews", "reviewsTab"],
              ] as const
            ).map(([idTab, key]) => (
              <button
                key={idTab}
                type="button"
                role="tab"
                aria-selected={tab === idTab}
                className={tab === idTab ? "tab active" : "tab"}
                onClick={() => setTab(idTab)}
              >
                {t(key)}
              </button>
            ))}
          </div>

          <section className="card profile-panel">
            {tab === "highlights" && (
              highlights.length === 0 ? (
                <p className="muted">{t("noHighlights")}</p>
              ) : (
              <ul className="highlights-grid">
                {highlights.map((h) => (
                  <li key={h.key}>
                    <span className="hi-icon" aria-hidden>
                      {h.icon}
                    </span>
                    <div>
                      <strong>{h.title}</strong>
                      <p className="muted">{h.desc}</p>
                    </div>
                  </li>
                ))}
              </ul>
              )
            )}

            {tab === "about" && (
              <div className="about-block">
                <h2>{t("about")}</h2>
                <p>{doctor.bio || "—"}</p>
                <h3>{t("education")}</h3>
                {doctor.education?.length ? (
                  <ul className="plain-list">
                    {doctor.education.map((ed) => (
                      <li key={ed}>{ed}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">—</p>
                )}
                <h3>{t("languages")}</h3>
                <p>{doctor.languages?.join(", ") || "—"}</p>
              </div>
            )}

            {tab === "location" && (
              <div className="location-panel">
                {doctor.locations.length > 1 && (
                  <label className="loc-select">
                    {t("chooseLocation")}
                    <select
                      value={activeLoc?.id ?? ""}
                      onChange={(e) => setActiveLocId(e.target.value)}
                    >
                      {doctor.locations.map((loc) => (
                        <option key={loc.id} value={loc.id}>
                          {loc.name} — {loc.city}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {activeLoc ? (
                  <>
                    <h3>{activeLoc.name}</h3>
                    <p>
                      {activeLoc.address}, {activeLoc.city}
                    </p>
                    {activeLoc.phone ? <p className="muted">{activeLoc.phone}</p> : null}
                    <a
                      className="maps-link"
                      href={mapsHref}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {t("openMaps")}
                    </a>
                    <div className="map-embed">
                      <iframe
                        title={`Mapa ${activeLoc.name}`}
                        src={embedSrc}
                        loading="lazy"
                        referrerPolicy="no-referrer-when-downgrade"
                        allowFullScreen
                      />
                    </div>
                    <p className="muted small map-query-hint" data-map-q={embedSrc}>
                      {/* debug-friendly: src always includes q= with address */}
                    </p>
                    <h4>{t("hours")}</h4>
                    <ul className="hours-list">
                      {doctor.hours
                        .filter((h) => h.locationId === activeLoc.id)
                        .map((h) => (
                          <li key={`${h.locationId}-${h.dayOfWeek}`}>
                            {t(DAY_KEYS[h.dayOfWeek])}: {formatTime(h.openTime, lang)}–
                            {formatTime(h.closeTime, lang)}
                          </li>
                        ))}
                    </ul>
                  </>
                ) : (
                  <p className="muted">—</p>
                )}
              </div>
            )}

            {tab === "reviews" && (
              <div className="reviews-panel">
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
                          {new Date(r.createdAt).toLocaleDateString(
                            lang === "es" ? "es-DO" : "en-US"
                          )}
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
                  <fieldset className="tag-fieldset">
                    <legend>{t("reviewTags")}</legend>
                    {(
                      [
                        ["puntualidad", "tagPunctuality"],
                        ["amabilidad", "tagKindness"],
                        ["explicacion", "tagClear"],
                      ] as const
                    ).map(([id, key]) => (
                      <label key={id} className="tag-chip">
                        <input
                          type="checkbox"
                          checked={reviewTags.includes(id)}
                          onChange={(e) => {
                            setReviewTags((prev) =>
                              e.target.checked
                                ? [...prev, id]
                                : prev.filter((x) => x !== id)
                            );
                          }}
                        />
                        {t(key)}
                      </label>
                    ))}
                  </fieldset>
                  <label>
                    {t("comment")}
                    <textarea
                      required
                      rows={3}
                      value={reviewComment}
                      onChange={(e) => setReviewComment(e.target.value)}
                    />
                  </label>
                  {reviewErr ? <StatusMessage kind="error">{reviewErr}</StatusMessage> : null}
                  {reviewMsg ? <StatusMessage kind="success">{reviewMsg}</StatusMessage> : null}
                  <button type="submit" className="btn btn-primary" disabled={reviewBusy}>
                    {reviewBusy ? t("loading") : t("submitReview")}
                  </button>
                </form>
              </div>
            )}
          </section>
        </div>

        <aside className="profile-booking card">
          <h2>{t("bookCardTitle")}</h2>
          <p className="muted small">{t("bookCardSub")}</p>

          {doctor.locations.length > 0 && (
            <label>
              {t("chooseLocation")}
              <select
                value={activeLoc?.id ?? ""}
                onChange={(e) => setActiveLocId(e.target.value)}
              >
                {doctor.locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          <h3 className="booking-slots-title">{t("availableSlots")}</h3>
          {openSlots.length === 0 ? (
            <p className="muted small">{t("noSlotsHere")}</p>
          ) : (
            <ul className="booking-slot-list">
              {openSlots.map((s) => (
                <li key={s.id}>
                  <Link
                    className="slot-chip"
                    to={`/doctors/${doctor.id}/book?slot=${encodeURIComponent(s.id)}`}
                  >
                    {formatTime(s.start, lang)}
                  </Link>
                </li>
              ))}
            </ul>
          )}

          <Link to={`/doctors/${doctor.id}/book`} className="btn btn-primary booking-cta">
            {t("bookCta")}
          </Link>
        </aside>
      </div>
    </div>
  );
}
