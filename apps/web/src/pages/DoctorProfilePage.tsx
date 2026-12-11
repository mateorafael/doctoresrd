/**
 * Public doctor profile with inline booking.
 */
import { AtiendeEn } from "../instituciones/AtiendeEn";
import { ReferPatientButton } from "../components/Referrals";
import { WhatsappButton } from "../components/WhatsappButton";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { FREE_MODE } from "../utils/freeMode";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { doctorMeta } from "../seo/content";
import { NOINDEX_ROBOTS } from "../seo/meta";
import { doctorPath } from "../seo/site";
import { SPECIALTY_BY_ID, specialtyPath } from "../seo/specialties";
import { useSeo } from "../seo/useSeo";
import { api, ApiError } from "../api/client";
import { ScheduleWeekGrid } from "../components/ScheduleWeekGrid";
import { InlineBookingForm } from "../components/InlineBookingForm";
import { StatusMessage } from "../components/StatusMessage";
import { VerifiedSeal } from "../components/VerifiedSeal";
import { EducationList } from "../components/EducationList";
import { useI18n } from "../i18n/context";
import type { DictKey } from "../i18n/dict";
import type { DoctorProfile, Slot, FeaturedTag, PracticeLocation, Review, Specialty } from "../types";
import { REVIEW_TAG_OPTIONS, tagLabelKey } from "../utils/reviewTags";
import { ReviewTag, ReviewTagList } from "../components/ReviewTag";
import { ReviewLoginRequired } from "../components/ReviewLoginRequired";
import { formatDate, formatTime } from "../utils/formatTime";
import { mapsEmbedUrl, mapsSearchUrl } from "../utils/maps";
import { locationAddressLine, locationOptionLabel } from "../utils/locationLabels";
import { languageLabel, sanitizeLanguageList } from "../utils/languagesCatalog";
import { doctorSpecialtyLine } from "../utils/specialtyLabels";
import { ProfileLinks } from "../components/ProfileLinks";
import { coerceEducation } from "../utils/education";
import { getDoctorToken } from "../auth/doctorSession";
import { getAccountToken, subscribeSession } from "../auth/accountSession";
import { getAdminToken } from "../auth/adminSession";
import { ProfileUnavailable, isProfileUnavailableCode } from "../components/ProfileUnavailable";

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


/** Initials for the placeholder portrait. */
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

/** Photo or initials. */
function DoctorPortrait({
  name,
  photoUrl,
  sizeClass = "",
  verified = false,
  sealLabel = "Verified",
  sealTooltip = "This user has verified their exequátur",
}: {
  name: string;
  photoUrl?: string;
  sizeClass?: string;
  verified?: boolean;
  sealLabel?: string;
  sealTooltip?: string;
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
        <VerifiedSeal label={sealLabel} tooltip={sealTooltip} />
      ) : null}
    </div>
  );
}

/** Profile page. */
export function DoctorProfilePage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { t, lang } = useI18n();
  const [specialties, setSpecialties] = useState<Specialty[]>([]);
  const [doctor, setDoctor] = useState<DoctorProfile | null>(null);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [activeLocId, setActiveLocId] = useState("");
  // Hide the phone "Reservar cita" bar while the booking card itself is on screen.
  const [bookingCardVisible, setBookingCardVisible] = useState(false);
  // Inline booking: the picked slot opens the form right under the grid (no /book page).
  const [selectedSlot, setSelectedSlot] = useState<Slot | null>(null);
  const [gridKey, setGridKey] = useState(0);

  const [reviewComment, setReviewComment] = useState("");
  const [reviewTags, setReviewTags] = useState<string[]>([]);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewMsg, setReviewMsg] = useState<string | null>(null);
  const [reviewErr, setReviewErr] = useState<string | null>(null);
  // Leaving a review requires a logged-in patient account (search and profiles stay public).
  const [patientToken, setPatientToken] = useState(() => getAccountToken("patient"));
  useEffect(() => subscribeSession(() => setPatientToken(getAccountToken("patient"))), []);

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
    setUnavailable(false);
    // The doctor (or an admin) can still see their own inactive profile (item 20).
    const viewerToken = getDoctorToken() || getAdminToken();
    try {
      const [doc, revs] = await Promise.all([
        api.getDoctor(id, viewerToken),
        api.getReviews(id, viewerToken).catch(() => [] as Review[]),
      ]);
      setDoctor(doc);
      setReviews(revs);
      setActiveLocId((prev) => prev || doc.locations[0]?.id || "");
    } catch (e) {
      setDoctor(null);
      if (e instanceof ApiError && e.status === 404 && isProfileUnavailableCode(e.code)) {
        setUnavailable(true);
      } else {
        setError(e instanceof ApiError ? e.message : t("errorGeneric"));
      }
    } finally {
      setLoading(false);
    }
  }, [id, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // SEO: canonical /doctores/:id/:slug (old /doctors/:id links are replaced in place).
  const { pathname, search, hash } = useLocation();
  useSeo(
    doctor
      ? { ...doctorMeta(doctor), ...(doctor.inactive ? { robots: NOINDEX_ROBOTS } : {}) }
      : null
  );
  useEffect(() => {
    if (!doctor || doctor.id !== id) return;
    const canonical = doctorPath(doctor);
    if (pathname !== canonical) navigate(`${canonical}${search}${hash}`, { replace: true });
  }, [doctor, id, pathname, search, hash, navigate]);

  const preSlotId = new URLSearchParams(search).get("slot") ?? "";
  const doctorLoadedId = doctor?.id;
  useEffect(() => {
    if (!doctorLoadedId || doctorLoadedId !== id) return;
    if (hash === "#reservar" || preSlotId) {
      requestAnimationFrame(() => document.getElementById("reservar")?.scrollIntoView({ block: "start" }));
    }
    if (!preSlotId) return;
    let cancelled = false;
    api.getSlots(doctorLoadedId).then((list) => {
      const found = list.find((sl) => sl.id === preSlotId);
      if (cancelled || !found) return;
      setActiveLocId(found.locationId);
      setSelectedSlot(found);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [doctorLoadedId, id, preSlotId, hash]);

  const hasDoctor = Boolean(doctor);
  useEffect(() => {
    if (!hasDoctor || typeof IntersectionObserver === "undefined") return;
    const el = document.getElementById("profile-booking");
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => setBookingCardVisible(entries.some((e) => e.isIntersecting)),
      { threshold: 0.15 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasDoctor]);

  const activeLoc: PracticeLocation | undefined = useMemo(() => {
    if (!doctor) return undefined;
    return doctor.locations.find((l) => l.id === activeLocId) ?? doctor.locations[0];
  }, [doctor, activeLocId]);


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
      items.push({ key: "rated", title: t("highlyRated"), desc: t("highlyRatedDesc"), icon: "★" });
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
      await api.createReview(
        {
          doctorId: id,
          comment: reviewComment,
          tags: reviewTags,
        },
        // Only logged-in patients can review; the token links the review to the account.
        patientToken
      );
      // Pending reviews stay off the public list until the doctor accepts.
      setReviewMsg(`${t("reviewThanks")} ${t("reviewPendingNote")}`);
      setReviewComment("");
      setReviewTags([]);
    } catch (err) {
      setReviewErr(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setReviewBusy(false);
    }
  }

  function focusBooking() {
    const el = document.getElementById("reservar");
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
    el?.focus({ preventScroll: true });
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

  if (unavailable) {
    return <ProfileUnavailable t={t} />;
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

  const embedSrc = activeLoc ? mapsEmbedUrl(activeLoc) : "";
  const mapsHref = activeLoc ? mapsSearchUrl(activeLoc) : "";
  const locationHours = doctor.hours.filter((h) =>
    activeLoc ? h.locationId === activeLoc.id : true
  );

  const hasEducation = coerceEducation(doctor.education).length > 0;
  const navItems: { id: SectionId; label: string }[] = [
    { id: "about", label: t("about") },
    ...(hasEducation ? [{ id: "education" as const, label: t("formation") }] : []),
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

      {doctor.inactive ? (
        <div className="plan-inactive-banner" role="status" data-testid="owner-inactive-banner">
          <p className="plan-inactive-title">
            <strong>{t(FREE_MODE ? "freeBannerTitle" : "inactiveBannerTitle")}</strong>
          </p>
          <p className="small">{t(FREE_MODE ? "freeOwnerInactiveBody" : "ownerInactiveBody")}</p>
          <Link to={FREE_MODE ? "/doctor#verification" : "/doctor#plan"} className="btn btn-primary">
            {t(FREE_MODE ? "freeBannerCta" : "ownerInactiveCta")}
          </Link>
        </div>
      ) : null}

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
                sealTooltip={t("exequaturSealTooltip")}
              />
              <div className="li-identity">
                <h1>
                  {doctor.name}
                  {doctor.isBoosted ? (
                    <span className="badge badge-boost">{t("boosted")}</span>
                  ) : null}
                </h1>
                <p className="li-headline">
                  {SPECIALTY_BY_ID[doctor.specialtyId] ? (
                    <Link
                      to={specialtyPath(SPECIALTY_BY_ID[doctor.specialtyId])}
                      className="li-headline__link"
                      data-testid="profile-specialty-link"
                    >
                      {doctorSpecialtyLine(doctor, lang, specialties)}
                    </Link>
                  ) : (
                    doctorSpecialtyLine(doctor, lang, specialties)
                  )}
                </p>
                {/* Place = the selected/primary consultorio; nothing without one. */}
                {activeLoc && locationAddressLine(activeLoc) ? (
                  <p className="li-location muted">{locationAddressLine(activeLoc)}</p>
                ) : null}
                <div className="li-rating-row">
                  <button
                    type="button"
                    className="linkish"
                    onClick={() => scrollToSection("reviews")}
                  >
                    {doctor.ratingsCount} {t("reviews")}
                  </button>
                </div>
                <ReviewTagList
                  className="featured-tag-list"
                  ariaLabel={t("featuredTags")}
                  tags={featuredTags}
                  labelFor={(id) => t(tagLabelKey(id))}
                />
                <ProfileLinks
                  websiteUrl={doctor.websiteUrl}
                  publicationsUrl={doctor.publicationsUrl}
                  instagramUrl={doctor.instagramUrl}
                />
                <WhatsappButton number={doctor.whatsappNumber} doctorName={doctor.name} />
                <ReferPatientButton doctorId={doctor.id} doctorName={doctor.name} />
              </div>
            </div>
          </header>
          <AtiendeEn doctorId={doctor.id} />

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

          {hasEducation ? (
            <section id="profile-section-education" className="card li-section-card">
              <h2>{t("formation")}</h2>
              <EducationList education={doctor.education} lang={lang} />
            </section>
          ) : null}

          <section id="profile-section-languages" className="card li-section-card">
            <h2>{t("languages")}</h2>
            {doctor.languages?.length ? (
              <ul className="li-chip-list li-chip-list--names">
                {sanitizeLanguageList(doctor.languages).map((langCode) => (
                  <li key={langCode}>{languageLabel(langCode, lang)}</li>
                ))}
              </ul>
            ) : (
              <p className="muted">—</p>
            )}
          </section>

        {doctor.inactive ? (
          <aside className="profile-booking card" id="profile-booking">
            <h2>{t("bookCardTitle")}</h2>
            <p className="muted small">{t("bookingUnavailableInactive")}</p>
          </aside>
        ) : (
        <aside className="profile-booking card" id="profile-booking">
          <h2 id="reservar" tabIndex={-1}>{t("bookCardTitle")}</h2>
          <p className="muted small">{t("bookCardSub")}</p>

          {doctor.locations.length > 0 && (
            <label>
              {t("chooseLocation")}
              <select
                value={activeLoc?.id ?? ""}
                onChange={(e) => { setActiveLocId(e.target.value); setSelectedSlot(null); }}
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
          <ScheduleWeekGrid
            mode="book"
            doctorId={doctor.id}
            locations={doctor.locations}
            locationId={activeLoc?.id ?? activeLocId}
            key={gridKey}
            onLocationIdChange={(lid) => { setActiveLocId(lid); setSelectedSlot(null); }}
            hideLocationSelect
            compact
            selectedSlotId={selectedSlot?.id ?? ""}
            onSelectSlot={(slot) => setSelectedSlot(slot)}
          />

          {selectedSlot ? (
            <InlineBookingForm
              key={selectedSlot.id}
              doctorId={doctor.id}
              doctorName={doctor.name}
              slot={selectedSlot}
              location={doctor.locations.find((l) => l.id === selectedSlot.locationId)}
              onClose={() => setSelectedSlot(null)}
              onBookAnother={() => { setSelectedSlot(null); setGridKey((k) => k + 1); }}
            />
          ) : null}
        </aside>
        )}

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
                      {locationOptionLabel(loc)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {activeLoc ? (
              <>
                <h3 className="li-subhead">{activeLoc.name}</h3>
                <p>{locationAddressLine(activeLoc)}</p>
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
                    <ReviewTagList
                      tags={(r.tags ?? []).map((id) => ({ id }))}
                      labelFor={(id) => t(tagLabelKey(id))}
                    />
                    <p>{r.comment}</p>
                    <p className="muted small">
                      {formatDate(r.createdAt, lang)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            <h3>{t("leaveReview")}</h3>
            {!patientToken ? (
              <ReviewLoginRequired />
            ) : (
            <>
            <p className="muted small">{t("reviewPendingNote")}</p>
            <form className="stack-form" onSubmit={onReview}>
              <p className="muted small">{t("reviewNameFromAccount")}</p>
              <fieldset className="tag-fieldset review-tag-picker">
                <legend>{t("reviewTags")}</legend>
                {REVIEW_TAG_OPTIONS.map((tagId) => (
                  <ReviewTag
                    key={tagId}
                    tagId={tagId}
                    label={t(tagLabelKey(tagId))}
                    selected={reviewTags.includes(tagId)}
                    onToggle={(checked) => {
                      setReviewTags((prev) =>
                        checked
                          ? prev.includes(tagId) ? prev : [...prev, tagId]
                          : prev.filter((x) => x !== tagId)
                      );
                    }}
                  />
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
            </>
            )}
          </section>
        </div>

      </div>

      {/* Phones/tablets: the booking card sits below the whole profile, so keep a
          "Reservar cita" bar pinned to the bottom of the screen. */}
      {doctor.inactive ? null : (
      <div
        className={`profile-mobile-cta${bookingCardVisible ? " is-hidden" : ""}`}
        aria-hidden={bookingCardVisible || undefined}
      >
        <button type="button" className="btn btn-primary" onClick={focusBooking}>
          {t("bookCta")}
        </button>
      </div>
      )}
    </div>
  );
}
