import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { api, ApiError } from "../api/client";
import { StatusMessage } from "../components/StatusMessage";
import { useI18n } from "../i18n/context";
import type { DictKey } from "../i18n/dict";
import type { DoctorProfile, FeaturedTag, PracticeLocation, Review, Slot, Specialty } from "../types";
import { REVIEW_TAG_OPTIONS, tagLabelKey } from "../utils/reviewTags";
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

type SectionId = "about" | "education" | "languages" | "location" | "hours" | "reviews";

function isSlotOpen(s: Slot): boolean {
  if (s.status) return s.status === "open";
  return s.available !== false;
}

function doctorInitials(name: string): string {
  const parts = name
    .replace(/^(Dra?\.|Dr\.)\s+/i, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[parts.length - 1][0] ?? ""}`.toUpperCase();
}

function DoctorPortrait({
  name,
  photoUrl,
  sizeClass = "",
  verified = false,
  sealLabel = "Verified",
}: {
  name: string;
  photoUrl?: string;
  sizeClass?: string;
  verified?: boolean;
  sealLabel?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [photoUrl]);

  const showPhoto = Boolean(photoUrl) && !failed;

  return (
    <div className={`li-avatar-wrap ${sizeClass}`.trim()}>
      <div className="li-avatar" aria-hidden={!showPhoto}>
        {showPhoto ? (
          <img
            src={photoUrl}
            alt={name}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
          />
        ) : (
          <span className="li-avatar-fallback" aria-hidden>
            {doctorInitials(name)}
          </span>
        )}
      </div>
      {verified ? (
        <span className="exequatur-seal" title={sealLabel} aria-label={sealLabel}>
          ✓
        </span>
      ) : null}
    </div>
  );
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
  const [activeLocId, setActiveLocId] = useState("");

  const [reviewName, setReviewName] = useState("");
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

  const featuredTags: FeaturedTag[] = useMemo(() => {
    if (doctor?.featuredTags?.length) return doctor.featuredTags;
    // Client-side fallback: count >= 5
    const counts = new Map<string, number>();
    for (const r of reviews) {
      for (const tag of r.tags ?? []) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .filter(([, c]) => c >= 5)
      .map(([id, count]) => ({ id, count }))
      .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
  }, [doctor, reviews]);

  const highlights = useMemo(() => {
    if (!doctor) return [] as { key: string; title: string; desc: string; icon: string }[];
    const items: { key: string; title: string; desc: string; icon: string }[] = [];
    const recomendado = featuredTags.find((t) => t.id === "recomendado");
    if (recomendado) {
      items.push({ key: "rated", title: t("highlyRated"), desc: t("highlyRatedDesc"), icon: "♥" });
    }
    const punctual = featuredTags.find((t) => t.id === "puntualidad");
    if (punctual) {
      items.push({ key: "punctual", title: t("goodWait"), desc: t("goodWaitDesc"), icon: "⏱" });
    }
    if (doctor.verificationStatus === "verified") {
      items.push({ key: "verified", title: t("verifiedProfile"), desc: t("verifiedDesc"), icon: "✓" });
    }
    return items;
  }, [doctor, featuredTags, t]);

  async function onReview(e: FormEvent) {
    e.preventDefault();
    if (!id) return;
    setReviewBusy(true);
    setReviewErr(null);
    setReviewMsg(null);
    try {
      await api.createReview({
        doctorId: id,
        comment: reviewComment,
        patientDisplayName: reviewName,
        tags: reviewTags,
      });
      // Pending reviews stay off the public list until the doctor accepts.
      setReviewMsg(`${t("reviewThanks")} ${t("reviewPendingNote")}`);
      setReviewComment("");
      setReviewName("");
      setReviewTags([]);
    } catch (err) {
      setReviewErr(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setReviewBusy(false);
    }
  }

  function scrollToSection(section: SectionId) {
    const el = document.getElementById(`profile-section-${section}`);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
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
  const embedSrc = activeLoc ? mapsEmbedUrl(activeLoc) : "";
  const mapsHref = activeLoc ? mapsSearchUrl(activeLoc) : "";
  const locationHours = doctor.hours.filter((h) =>
    activeLoc ? h.locationId === activeLoc.id : true
  );

  const navItems: { id: SectionId; label: string }[] = [
    { id: "about", label: t("about") },
    { id: "education", label: t("formation") },
    { id: "languages", label: t("languages") },
    { id: "location", label: t("locationsAndMap") },
    { id: "hours", label: t("hours") },
    { id: "reviews", label: t("reviewsTab") },
  ];

  return (
    <div className="page profile-page">
      <p className="back-link">
        <Link to="/">{t("back")}</Link>
      </p>

      <div className="profile-layout">
        <div className="profile-main">
          <header className="li-profile-card card">
            <div className={`li-cover${doctor.coverUrl ? " has-image" : ""}`} aria-hidden>
              {doctor.coverUrl ? (
                <img className="li-cover-img" src={doctor.coverUrl} alt="" />
              ) : null}
            </div>
            <div className="li-profile-body">
              <DoctorPortrait
                name={doctor.name}
                photoUrl={doctor.photoUrl}
                verified={doctor.verificationStatus === "verified"}
                sealLabel={t("exequaturSeal")}
              />
              <div className="li-identity">
                <h1>
                  {doctor.name}
                  {doctor.isBoosted ? (
                    <span className="badge badge-boost">{t("boosted")}</span>
                  ) : null}
                </h1>
                <p className="li-headline">{doctorSpecialtyLine(doctor, lang, specialties)}</p>
                {activeLoc ? (
                  <p className="li-location muted">
                    {activeLoc.address}, {activeLoc.city}
                  </p>
                ) : (
                  <p className="li-location muted">{doctor.city}</p>
                )}
                <div className="li-rating-row">
                  <button
                    type="button"
                    className="linkish"
                    onClick={() => scrollToSection("reviews")}
                  >
                    {doctor.ratingsCount} {t("reviews")}
                  </button>
                </div>
                {featuredTags.length > 0 ? (
                  <ul className="featured-tag-list" aria-label={t("featuredTags")}>
                    {featuredTags.map((ft) => (
                      <li key={ft.id} className="featured-tag-chip">
                        {t(tagLabelKey(ft.id))}
                        <span className="muted small"> · {ft.count}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {(website || publications || instagram) && (
                  <ul className="profile-links li-links">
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
          </header>

          <nav className="profile-tabs li-section-nav" aria-label={t("profile")}>
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className="tab"
                onClick={() => scrollToSection(item.id)}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {highlights.length > 0 ? (
            <section className="card li-section-card">
              <h2>{t("highlights")}</h2>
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
            </section>
          ) : null}

          <section id="profile-section-about" className="card li-section-card">
            <h2>{t("about")}</h2>
            <p className="li-section-body">{doctor.bio || "—"}</p>
          </section>

          <section id="profile-section-education" className="card li-section-card">
            <h2>{t("formation")}</h2>
            {doctor.education?.length ? (
              <ul className="li-edu-list">
                {doctor.education.map((ed) => (
                  <li key={ed}>
                    <span className="li-edu-icon" aria-hidden>
                      🎓
                    </span>
                    <span>{ed}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">—</p>
            )}
          </section>

          <section id="profile-section-languages" className="card li-section-card">
            <h2>{t("languages")}</h2>
            {doctor.languages?.length ? (
              <ul className="li-chip-list">
                {doctor.languages.map((langCode) => (
                  <li key={langCode}>{langCode}</li>
                ))}
              </ul>
            ) : (
              <p className="muted">—</p>
            )}
          </section>

          <section id="profile-section-location" className="card li-section-card">
            <h2>{t("locationsAndMap")}</h2>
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
                <h3 className="li-subhead">{activeLoc.name}</h3>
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
              </>
            ) : (
              <p className="muted">—</p>
            )}
          </section>

          <section id="profile-section-hours" className="card li-section-card">
            <h2>{t("hours")}</h2>
            {locationHours.length ? (
              <ul className="hours-list">
                {locationHours.map((h) => (
                  <li key={`${h.locationId}-${h.dayOfWeek}`}>
                    {t(DAY_KEYS[h.dayOfWeek])}: {formatTime(h.openTime, lang)}–
                    {formatTime(h.closeTime, lang)}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">—</p>
            )}
          </section>

          <section id="profile-section-reviews" className="card li-section-card">
            <h2>{t("reviewsTitle")}</h2>
            {reviews.length === 0 ? (
              <StatusMessage kind="empty">{t("noResults")}</StatusMessage>
            ) : (
              <ul className="review-list">
                {reviews.map((r) => (
                  <li key={r.id}>
                    <div className="review-head">
                      <strong>{r.patientDisplayName}</strong>
                    </div>
                    {(r.tags ?? []).length > 0 ? (
                      <ul className="review-tag-list">
                        {(r.tags ?? []).map((tag) => (
                          <li key={tag} className="review-tag-chip">
                            {t(tagLabelKey(tag))}
                          </li>
                        ))}
                      </ul>
                    ) : null}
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
            <p className="muted small">{t("reviewPendingNote")}</p>
            <form className="stack-form" onSubmit={onReview}>
              <label>
                {t("yourName")}
                <input
                  required
                  value={reviewName}
                  onChange={(e) => setReviewName(e.target.value)}
                />
              </label>
              <fieldset className="tag-fieldset">
                <legend>{t("reviewTags")}</legend>
                {REVIEW_TAG_OPTIONS.map((tagId) => (
                  <label key={tagId} className="tag-chip">
                    <input
                      type="checkbox"
                      checked={reviewTags.includes(tagId)}
                      onChange={(e) => {
                        setReviewTags((prev) =>
                          e.target.checked
                            ? [...prev, tagId]
                            : prev.filter((x) => x !== tagId)
                        );
                      }}
                    />
                    {t(tagLabelKey(tagId))}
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
