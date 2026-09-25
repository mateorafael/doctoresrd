import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  DEFAULT_SEARCH_RADIUS_MILES,
  SEARCH_RADIUS_OPTIONS_MILES,
  SEARCH_RADIUS_UNLIMITED_MILES,
} from "../utils/searchRadius";
import { api, ApiError } from "../api/client";
import { LanguageCombobox } from "../components/LanguageCombobox";
import { StatusMessage } from "../components/StatusMessage";
import { useI18n } from "../i18n/context";
import type { DoctorSummary, Gender, Specialty } from "../types";
import { resolveUserLocation } from "../utils/geolocation";
import {
  radiusMilesForApi,
  searchOriginFromGeo,
} from "../utils/searchPolicy";
import { doctorSpecialtyLine } from "../utils/specialtyLabels";
import { PHONE_QUERY } from "../utils/useMediaQuery";

export function HomePage() {
  const { t, lang } = useI18n();
  const [specialties, setSpecialties] = useState<Specialty[]>([]);
  const [doctors, setDoctors] = useState<DoctorSummary[] | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locationNote, setLocationNote] = useState<string | null>(null);
  const [userLat, setUserLat] = useState<number | null>(null);
  const [userLng, setUserLng] = useState<number | null>(null);

  const [nameQ, setNameQ] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [subspecialty, setSubspecialty] = useState("");
  const [gender, setGender] = useState<"" | Gender>("");
  const [language, setLanguage] = useState("");
  const [radiusMiles, setRadiusMiles] = useState(DEFAULT_SEARCH_RADIUS_MILES);

  const selectedSpec = specialties.find((s) => s.id === specialty);
  const resultsRef = useRef<HTMLElement | null>(null);
  const wasLoading = useRef(false);

  // Phones: the filter form fills the first screen, so bring the results into view once a
  // search finishes (desktop shows them next to the form already).
  useEffect(() => {
    if (wasLoading.current && !loading && hasSearched) {
      if (typeof window !== "undefined" && window.matchMedia?.(PHONE_QUERY).matches) {
        resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
    wasLoading.current = loading;
  }, [loading, hasSearched]);

  const runSearch = useCallback(async () => {
    setHasSearched(true);
    setLoading(true);
    setError(null);
    setLocationNote(null);

    try {
      const geo = await resolveUserLocation();
      const origin = searchOriginFromGeo(geo);
      // Missing/denied geo: soft nationwide note only — never block. No city filter:
      // distance to the doctors' consultorios is what narrows results.

      if (origin.applyRadius && origin.lat != null && origin.lng != null) {
        setUserLat(origin.lat);
        setUserLng(origin.lng);
      } else {
        setUserLat(null);
        setUserLng(null);
      }
      setLocationNote(t(origin.locationNoteKey));

      const list = await api.searchDoctors({
        q: nameQ.trim() || undefined,
        specialty: specialty || undefined,
        subspecialty: subspecialty || undefined,
        gender: gender || undefined,
        language: language || undefined,
        lat: origin.lat,
        lng: origin.lng,
        // Preserve 0 = Sin límite; omit radius entirely without coords.
        radiusMiles: radiusMilesForApi(radiusMiles, origin.applyRadius),
      });
      setDoctors(list);
    } catch (e) {
      setDoctors(null);
      setError(e instanceof ApiError ? e.message : t("errorGeneric"));
    } finally {
      setLoading(false);
    }
  }, [nameQ, specialty, subspecialty, gender, language, radiusMiles, t]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const specs = await api.getSpecialties();
        if (!cancelled) setSpecialties(specs);
      } catch {
        /* filters still usable without specialty list */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void runSearch();
  }

  function onClear() {
    setNameQ("");
    setSpecialty("");
    setSubspecialty("");
    setGender("");
    setLanguage("");
    setRadiusMiles(DEFAULT_SEARCH_RADIUS_MILES);
    setUserLat(null);
    setUserLng(null);
    setLocationNote(null);
    setHasSearched(false);
    setDoctors(null);
    setError(null);
    setLoading(false);
  }

  function specLabel(s: Specialty) {
    return lang === "es" ? s.nameEs : s.name;
  }

  function radiusLabel(n: number) {
    if (n <= 0) return t("radiusUnlimited");
    return lang === "es" ? `${n} millas` : `${n} miles`;
  }

  return (
    <div className="page">
      <h1>{t("searchTitle")}</h1>
      <p className="muted">{t("tagline")}</p>
      <p className="muted small">{t("locationPromptHint")}</p>

      <form className="filters card" onSubmit={onSubmit}>
        <div className="filter-grid">
          <label>
            {t("doctorName")}
            <input
              type="text"
              value={nameQ}
              onChange={(e) => setNameQ(e.target.value)}
              placeholder={t("doctorNamePlaceholder")}
              autoComplete="name"
            />
          </label>
          <label>
            {t("radiusMiles")}
            <select
              value={radiusMiles}
              onChange={(e) => setRadiusMiles(Number(e.target.value))}
              aria-label={t("radiusNearYou")}
            >
              {SEARCH_RADIUS_OPTIONS_MILES.map((n) => (
                <option key={n} value={n}>
                  {radiusLabel(n)}
                </option>
              ))}
              <option value={SEARCH_RADIUS_UNLIMITED_MILES}>
                {t("radiusUnlimited")}
              </option>
            </select>
          </label>
          <label>
            {t("specialty")}
            <select
              value={specialty}
              onChange={(e) => {
                setSpecialty(e.target.value);
                setSubspecialty("");
              }}
            >
              <option value="">{t("allSpecialties")}</option>
              {specialties.map((s) => (
                <option key={s.id} value={s.id}>
                  {specLabel(s)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("subspecialty")}
            <select
              value={subspecialty}
              onChange={(e) => setSubspecialty(e.target.value)}
              disabled={!selectedSpec?.subspecialties.length}
            >
              <option value="">{t("allSpecialties")}</option>
              {selectedSpec?.subspecialties.map((sub) => (
                <option key={sub.id} value={sub.id}>
                  {lang === "es" ? sub.nameEs : sub.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("gender")}
            <select
              value={gender}
              onChange={(e) => setGender(e.target.value === "female" || e.target.value === "male" ? e.target.value : "")}
            >
              <option value="">{t("genderAny")}</option>
              <option value="female">{t("genderFemale")}</option>
              <option value="male">{t("genderMale")}</option>
            </select>
          </label>
          <div className="field">
            <label htmlFor="search-language">{t("languages")}</label>
            <LanguageCombobox
              inputId="search-language"
              value={language}
              onSelect={setLanguage}
              onClear={() => setLanguage("")}
              anyLabel={t("languageAny")}
              placeholder={t("languageAny")}
            />
          </div>
        </div>
        <div className="filter-actions">
          <button type="submit" className="btn btn-primary">
            {t("search")}
          </button>
          <button type="button" className="btn btn-secondary" onClick={onClear}>
            {t("clear")}
          </button>
        </div>
      </form>

      {!hasSearched && !loading && (
        <section className="home-hero" aria-label={t("homeHeroTitle")}>
          <div className="home-hero-icon" aria-hidden>
            ✚
          </div>
          <h2>{t("homeHeroTitle")}</h2>
          <p className="home-hero-lead">{t("homeHeroLead")}</p>
          <ul className="home-hero-features">
            <li>{t("homeHeroFeature1")}</li>
            <li>{t("homeHeroFeature2")}</li>
            <li>{t("homeHeroFeature3")}</li>
          </ul>
          <p className="home-hero-hint">{t("homeHeroHint")}</p>
        </section>
      )}

      {hasSearched && (
        <section aria-live="polite" className="search-results" ref={resultsRef}>
          <h2 className="section-title">{t("results")}</h2>
          {locationNote && !error && (
            <p className="muted small" role="status">
              {locationNote}
              {userLat != null && userLng != null
                ? ` · ${radiusLabel(radiusMiles)}`
                : null}
            </p>
          )}
          {loading && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
          {!loading && error && (
            <StatusMessage kind="error" onRetry={() => void runSearch()} retryLabel={t("retry")}>
              {error}
            </StatusMessage>
          )}
          {!loading && !error && doctors && doctors.length === 0 && (
            <StatusMessage kind="empty">{t("noResults")}</StatusMessage>
          )}
          {!loading && !error && doctors && doctors.length > 0 && (
            <ul className="doctor-list">
              {doctors.map((d) => (
                <li key={d.id}>
                  <Link to={`/doctors/${d.id}`} className="doctor-card card">
                    <div className="doctor-card-top">
                      <div className="avatar" aria-hidden>
                        {d.photoUrl ? (
                          <img src={d.photoUrl} alt="" />
                        ) : (
                          d.name.charAt(0)
                        )}
                      </div>
                      <div className="doctor-card-text">
                        <h3>
                          {d.name}
                          {d.isBoosted && (
                            <span className="badge badge-boost">{t("boosted")}</span>
                          )}
                        </h3>
                        <p className="muted">
                          {doctorSpecialtyLine(d, lang, specialties)}
                        </p>
                        {d.locationLabel ? (
                          <p className="muted">{d.locationLabel}</p>
                        ) : null}
                        {d.ratingsCount > 0 ? (
                          <p className="muted small">
                            {d.ratingsCount} {t("reviews")}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
