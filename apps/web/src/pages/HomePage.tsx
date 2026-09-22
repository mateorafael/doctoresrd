import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  DEFAULT_SEARCH_RADIUS_MILES,
  SEARCH_RADIUS_OPTIONS_MILES,
  SEARCH_RADIUS_UNLIMITED_MILES,
} from "../utils/searchRadius";
import { api, ApiError } from "../api/client";
import { StatusMessage } from "../components/StatusMessage";
import { useI18n } from "../i18n/context";
import type { DoctorSummary, Specialty } from "../types";
import { resolveUserLocation } from "../utils/geolocation";
import { LANGUAGE_CATALOG } from "../utils/languagesCatalog";
import { doctorSpecialtyLine } from "../utils/specialtyLabels";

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
  const [city, setCity] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [subspecialty, setSubspecialty] = useState("");
  const [gender, setGender] = useState("");
  const [language, setLanguage] = useState("");
  const [radiusMiles, setRadiusMiles] = useState(DEFAULT_SEARCH_RADIUS_MILES);

  const selectedSpec = specialties.find((s) => s.id === specialty);

  const runSearch = useCallback(async () => {
    setHasSearched(true);
    setLoading(true);
    setError(null);
    setLocationNote(null);

    try {
      const geo = await resolveUserLocation();
      let lat: number | undefined;
      let lng: number | undefined;

      if (geo.status === "ok") {
        lat = geo.lat;
        lng = geo.lng;
        setUserLat(lat);
        setUserLng(lng);
        setLocationNote(t("locationUsing"));
      } else {
        setUserLat(null);
        setUserLng(null);
        if (geo.status === "denied") {
          setLocationNote(t("locationDenied"));
        } else if (geo.status === "unsupported") {
          setLocationNote(t("locationUnsupported"));
        } else {
          setLocationNote(t("locationUnavailable"));
        }

        const cityTrim = city.trim();
        if (!cityTrim) {
          setDoctors(null);
          setError(t("locationNeedCity"));
          return;
        }
      }

      const list = await api.searchDoctors({
        q: nameQ.trim() || undefined,
        city: city.trim() || undefined,
        specialty: specialty || undefined,
        subspecialty: subspecialty || undefined,
        gender: gender || undefined,
        language: language || undefined,
        lat,
        lng,
        radiusMiles: lat !== undefined && lng !== undefined ? radiusMiles : undefined,
      });
      setDoctors(list);
    } catch (e) {
      setDoctors(null);
      setError(e instanceof ApiError ? e.message : t("errorGeneric"));
    } finally {
      setLoading(false);
    }
  }, [nameQ, city, specialty, subspecialty, gender, language, radiusMiles, t]);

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
    setCity("");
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
            {t("city")}
            <input
              type="text"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder={t("cityPlaceholder")}
              autoComplete="address-level2"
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
            <select value={gender} onChange={(e) => setGender(e.target.value)}>
              <option value="">{t("genderAny")}</option>
              <option value="female">{t("genderFemale")}</option>
              <option value="male">{t("genderMale")}</option>
              <option value="other">{t("genderOther")}</option>
            </select>
          </label>
          <label>
            {t("languages")}
            <select value={language} onChange={(e) => setLanguage(e.target.value)}>
              <option value="">{t("languageAny")}</option>
              {LANGUAGE_CATALOG.map((l) => (
                <option key={l.code} value={l.code}>
                  {lang === "es" ? l.nameEs : l.name}
                </option>
              ))}
            </select>
          </label>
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
        <section aria-live="polite">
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
                      <div>
                        <h3>
                          {d.name}
                          {d.isBoosted && (
                            <span className="badge badge-boost">{t("boosted")}</span>
                          )}
                        </h3>
                        <p className="muted">
                          {doctorSpecialtyLine(d, lang, specialties)}
                        </p>
                        <p className="muted">{d.city}</p>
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
