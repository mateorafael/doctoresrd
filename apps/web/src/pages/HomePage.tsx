/**
 * Homepage: typewriter headline and search, nothing else under the search bar.
 */
import { beginLatestRequest } from "../utils/latestRequest";
import { InstSearchHits, InstSearchPanel } from "../instituciones/InstSearch";
import { institucionesEnabled } from "../instituciones/flag";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  DEFAULT_SEARCH_RADIUS_KM,
  SEARCH_RADIUS_OPTIONS_KM,
  SEARCH_RADIUS_UNLIMITED_KM,
} from "../utils/searchRadius";
import { api, ApiError } from "../api/client";
import { HeroTypewriter } from "../components/HeroTypewriter";
import { LanguageCombobox } from "../components/LanguageCombobox";
import { StatusMessage } from "../components/StatusMessage";
import { useI18n } from "../i18n/context";
import type { Gender, PublicDoctorSummary, Specialty } from "../types";
import { resolveUserLocation } from "../utils/geolocation";
import {
  radiusKmForApi,
  searchOriginFromGeo,
} from "../utils/searchPolicy";
import { doctorSpecialtyLine } from "../utils/specialtyLabels";
import { PHONE_QUERY } from "../utils/useMediaQuery";
import { doctorPath } from "../seo/site";

/** ?q= from the WebSite SearchAction (sitelinks search) / shared search links. */
function initialQuery(): string {
  if (typeof window === "undefined") return "";
  try {
    return (new URLSearchParams(window.location.search).get("q") ?? "").trim().slice(0, 100);
  } catch {
    return "";
  }
}

/** Homepage. */
export function HomePage() {
  const { t, lang } = useI18n();
  const [sp, setSp] = useSearchParams();
  const clinicMode = institucionesEnabled() && sp.get("buscar") === "clinicas";
  const [clinicActive, setClinicActive] = useState<boolean | null>(null);
  const setMode = (m: "doctores" | "clinicas") => setSp(m === "clinicas" ? { buscar: "clinicas" } : {}, { replace: true });
  const [specialties, setSpecialties] = useState<Specialty[]>([]);
  const [doctors, setDoctors] = useState<PublicDoctorSummary[] | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locationNote, setLocationNote] = useState<string | null>(null);
  const [userLat, setUserLat] = useState<number | null>(null);
  const [userLng, setUserLng] = useState<number | null>(null);

  const [nameQ, setNameQ] = useState(initialQuery);
  const [specialty, setSpecialty] = useState("");
  const [subspecialty, setSubspecialty] = useState("");
  const [gender, setGender] = useState<"" | Gender>("");
  const [language, setLanguage] = useState("");
  const [radiusKm, setRadiusKm] = useState(DEFAULT_SEARCH_RADIUS_KM);

  const selectedSpec = specialties.find((s) => s.id === specialty);
  const resultsRef = useRef<HTMLElement | null>(null);
  const wasLoading = useRef(false);
  const searchGeneration = useRef(0);
  useEffect(() => () => { searchGeneration.current++; }, []);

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
    const current = beginLatestRequest(searchGeneration);
    setHasSearched(true);
    setLoading(true);
    setError(null);
    setLocationNote(null);

    try {
      const geo = await resolveUserLocation();
      if (!current()) return;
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
        radiusKm: radiusKmForApi(radiusKm, origin.applyRadius),
      });
      if (current()) setDoctors(list);
    } catch (e) {
      if (!current()) return;
      setDoctors(null);
      setError(e instanceof ApiError ? e.message : t("errorGeneric"));
    } finally {
      if (current()) setLoading(false);
    }
  }, [nameQ, specialty, subspecialty, gender, language, radiusKm, t]);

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

  // Arriving with ?q=… runs that search once.
  useEffect(() => {
    if (initialQuery()) void runSearch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void runSearch();
  }

  function onClear() {
    searchGeneration.current++;
    setLoading(false);
    setNameQ("");
    setSpecialty("");
    setSubspecialty("");
    setGender("");
    setLanguage("");
    setRadiusKm(DEFAULT_SEARCH_RADIUS_KM);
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
    return `${n} km`;
  }

  // Before any search the page is just the search card, centered in the hero area.
  // Same hero on both tabs: only the form changes until a search runs.
  const hasClinicParams = ["q", "ciudad", "ars", "servicio", "tipo"].some((k) => (sp.get(k) ?? "").trim());
  const idle = clinicMode ? !(clinicActive ?? hasClinicParams) : !hasSearched && !loading;
  const tabs = institucionesEnabled() ? (
    <div className="search-tabs" role="tablist" aria-label="¿Qué quieres buscar?" data-testid="search-tabs">
      <button type="button" role="tab" aria-selected={!clinicMode} className={`search-tab${!clinicMode ? " is-active" : ""}`} onClick={() => setMode("doctores")}>Doctores</button>
      <button type="button" role="tab" aria-selected={clinicMode} className={`search-tab${clinicMode ? " is-active" : ""}`} onClick={() => setMode("clinicas")}>Clínicas y hospitales</button>
    </div>
  ) : null;

  return (
    <div className={`page home-page${idle ? " home-page--idle" : ""}`}>
      {/* Item 21: the search card speaks for itself; keep a heading for screen readers / SEO. */}
      <h1 className="visually-hidden">{t("searchTitle")}</h1>
      {idle && <HeroTypewriter />}
      {tabs}
      {clinicMode ? <InstSearchPanel onActiveChange={setClinicActive} /> : (<>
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
            {t("radiusKm")}
            <select
              value={radiusKm}
              onChange={(e) => setRadiusKm(Number(e.target.value))}
              aria-label={t("radiusNearYou")}
            >
              {SEARCH_RADIUS_OPTIONS_KM.map((n) => (
                <option key={n} value={n}>
                  {radiusLabel(n)}
                </option>
              ))}
              <option value={SEARCH_RADIUS_UNLIMITED_KM}>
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

      {hasSearched && (
        <>
        <section aria-live="polite" className="search-results" ref={resultsRef}>
          <h2 className="section-title">{t("results")}</h2>
          {locationNote && !error && (
            <p className="muted small" role="status">
              {locationNote}
              {userLat != null && userLng != null
                ? ` · ${radiusLabel(radiusKm)}`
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
            <ul className="doctor-list" data-testid="search-results-list">
              {doctors.map((d) => (
                <li key={d.id}>
                  <Link to={doctorPath(d)} className="doctor-card card">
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
        {hasSearched ? <InstSearchHits q={nameQ} /> : null}
        </>
      )}
      </>)}
    </div>
  );
}
