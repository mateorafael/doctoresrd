import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../api/client";
import { StatusMessage } from "../components/StatusMessage";
import { StarRating } from "../components/StarRating";
import { useI18n } from "../i18n/context";
import type { DoctorSummary, Specialty } from "../types";
import { doctorSpecialtyLine } from "../utils/specialtyLabels";

export function HomePage() {
  const { t, lang } = useI18n();
  const [specialties, setSpecialties] = useState<Specialty[]>([]);
  const [doctors, setDoctors] = useState<DoctorSummary[] | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [nameQ, setNameQ] = useState("");
  const [city, setCity] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [subspecialty, setSubspecialty] = useState("");
  const [gender, setGender] = useState("");
  const [minRating, setMinRating] = useState("");

  const selectedSpec = specialties.find((s) => s.id === specialty);

  const runSearch = useCallback(async () => {
    setHasSearched(true);
    setLoading(true);
    setError(null);
    try {
      const list = await api.searchDoctors({
        q: nameQ.trim() || undefined,
        city: city.trim() || undefined,
        specialty: specialty || undefined,
        subspecialty: subspecialty || undefined,
        gender: gender || undefined,
        minRating: minRating ? Number(minRating) : undefined,
      });
      setDoctors(list);
    } catch (e) {
      setDoctors(null);
      setError(e instanceof ApiError ? e.message : t("errorGeneric"));
    } finally {
      setLoading(false);
    }
  }, [nameQ, city, specialty, subspecialty, gender, minRating, t]);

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
    setMinRating("");
    setHasSearched(false);
    setDoctors(null);
    setError(null);
    setLoading(false);
  }

  function specLabel(s: Specialty) {
    return lang === "es" ? s.nameEs : s.name;
  }

  return (
    <div className="page">
      <h1>{t("searchTitle")}</h1>
      <p className="muted">{t("tagline")}</p>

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
            {t("minRating")}
            <select value={minRating} onChange={(e) => setMinRating(e.target.value)}>
              <option value="">{t("genderAny")}</option>
              <option value="3">3+</option>
              <option value="4">4+</option>
              <option value="4.5">4.5+</option>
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
                        <p className="rating-line">
                          <StarRating value={d.ratingsAvg} />
                          <span>
                            {d.ratingsAvg.toFixed(1)} ({d.ratingsCount} {t("reviews")})
                          </span>
                        </p>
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
