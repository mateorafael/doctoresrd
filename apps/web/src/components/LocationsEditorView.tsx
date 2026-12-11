/**
 * Doctor's locations editor (view side): address, map pin, ARS, hours.
 */
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useI18n } from "../i18n/context";
import type { PracticeLocation } from "../types";
import { StatusMessage } from "./StatusMessage";
import { locationAddressLine } from "../utils/locationLabels";
import {
  emptyLocationDraft,
  hasMapCoords,
  locationApiErrorKey,
  locationDraftFrom,
  locationDraftToPayload,
  type LocationDraft,
  type LocationPayload,
} from "../utils/locationDraft";
import { mapsSearchUrl } from "../utils/maps";
import {
  GEOCODE_DEBOUNCE_MS,
  applyGeocodeMatch,
  draftPin,
  geocodeErrorKey,
  geocodeQuery,
  planGeocodeOutcome,
  withPin,
  withoutPin,
  type GeocodeErrorKey,
  type GeocodeMatch,
} from "../utils/locationPin";

// Leaflet only loads when a doctor opens the consultorios editor (not in the public bundle).
const LocationMap = lazy(() => import("./LocationMap"));

type GeoState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "placed" }
  | { status: "none" }
  | { status: "choices"; choices: GeocodeMatch[]; locked: boolean }
  | { status: "error"; key: GeocodeErrorKey };

/** Save, delete and geocode actions. */
export type LocationService = {
  create: (payload: LocationPayload) => Promise<PracticeLocation>;
  update: (id: string, payload: LocationPayload) => Promise<PracticeLocation>;
  remove: (id: string) => Promise<unknown>;
  /** Browser geolocation (optional helper to fill the coordinates). */
  locate?: () => Promise<
    { status: "ok"; lat: number; lng: number } | { status: "denied" | "unavailable" | "unsupported" }
  >;
  /** Address → map matches via our API (GET /geocode). */
  geocode?: (query: string) => Promise<GeocodeMatch[]>;
};

type Props = {
  locations: PracticeLocation[];
  onChange: (locations: PracticeLocation[]) => void;
  service: LocationService;
  /** Test hook: start with a pre-filled draft. */
  initialDraft?: LocationDraft;
};

/**
 * Consultorios editor. Deliberately NOT a <form>: it lives inside the doctor
 * area near the profile form, and a nested <form> never reaches React's
 * onSubmit in Chrome (the outer form swallows the submit event), which turned
 * "Agregar consultorio" into a full page reload. Buttons are type="button" and
 * Enter in a field triggers the same save.
 */
export function LocationsEditorView({ locations, onChange, service, initialDraft }: Props) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<LocationDraft>(initialDraft ?? emptyLocationDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<keyof LocationDraft | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<GeoState>({ status: "idle" });
  /** Re-center the map on the pin when bumped. */
  const [mapFocus, setMapFocus] = useState(0);
  const [manualOpen, setManualOpen] = useState(false);
  /** Render Leaflet only in the browser (never during SSR/tests). */
  const [mounted, setMounted] = useState(false);
  /** Last address we geocoded (or loaded), so we don't repeat the same lookup. */
  const lastQueryRef = useRef<string | null>(initialDraft ? geocodeQuery(initialDraft) : null);
  const geoSeqRef = useRef(0);
  /** The doctor placed the pin by hand: new geocodes only suggest, never move it. */
  const pinLockedRef = useRef(false);

  useEffect(() => setMounted(true), []);

  function set<K extends keyof LocationDraft>(key: K, value: string) {
    setDraft((d) => ({ ...d, [key]: value }));
    if (errorField === key) {
      setErrorField(null);
      setError(null);
    }
  }

  function focusField(field: keyof LocationDraft) {
    rootRef.current?.querySelector<HTMLInputElement>(`[data-field="${field}"]`)?.focus();
  }

  function resetGeo(next: LocationDraft) {
    geoSeqRef.current += 1;
    lastQueryRef.current = geocodeQuery(next);
    pinLockedRef.current = draftPin(next) !== null;
    setGeo({ status: "idle" });
    setManualOpen(false);
    setMapFocus((k) => k + 1);
  }

  function beginEdit(loc: PracticeLocation) {
    const next = locationDraftFrom(loc);
    setEditingId(loc.id);
    setDraft(next);
    resetGeo(next);
    setError(null);
    setErrorField(null);
    setMsg(null);
    requestAnimationFrame(() => focusField("name"));
  }

  function cancelEdit() {
    const next = emptyLocationDraft();
    setEditingId(null);
    setDraft(next);
    resetGeo(next);
    lastQueryRef.current = null;
    setErrorField(null);
  }

  const serviceRef = useRef(service);
  serviceRef.current = service;
  const canGeocode = Boolean(service.geocode);

  const runGeocode = useCallback(
    async (query: string, force = false) => {
      const geocode = serviceRef.current.geocode;
      if (!geocode) return;
      if (!force && query === lastQueryRef.current) return;
      lastQueryRef.current = query;
      const seq = ++geoSeqRef.current;
      setGeo({ status: "loading" });
      try {
        const results = await geocode(query);
        if (seq !== geoSeqRef.current) return; // a newer lookup (or reset) won
        const plan = planGeocodeOutcome(results, { pinLocked: pinLockedRef.current });
        if (plan.status === "placed") {
          setDraft((d) => applyGeocodeMatch(d, plan.match));
          setMapFocus((k) => k + 1);
          setGeo({ status: "placed" });
        } else if (plan.status === "choices") {
          setGeo({ status: "choices", choices: plan.choices, locked: pinLockedRef.current });
        } else {
          setGeo({ status: "none" });
        }
      } catch (err) {
        if (seq !== geoSeqRef.current) return;
        setGeo({ status: "error", key: geocodeErrorKey(err as { status?: number; code?: string }) });
      }
    },
    []
  );

  const query = geocodeQuery(draft);

  // Geocode once the doctor stops typing the address / city.
  useEffect(() => {
    if (!canGeocode || !query || query === lastQueryRef.current) return;
    const timer = setTimeout(() => void runGeocode(query), GEOCODE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query, runGeocode, canGeocode]);

  function onAddressBlur() {
    if (query && query !== lastQueryRef.current) void runGeocode(query);
  }

  function pickMatch(match: GeocodeMatch) {
    setDraft((d) => applyGeocodeMatch(d, match));
    pinLockedRef.current = false;
    setMapFocus((k) => k + 1);
    setGeo({ status: "placed" });
    clearCoordError();
  }

  function clearCoordError() {
    if (errorField === "lat" || errorField === "lng") {
      setErrorField(null);
      setError(null);
    }
  }

  const onPinChange = useCallback(
    (lat: number, lng: number) => {
      pinLockedRef.current = true;
      setDraft((d) => withPin(d, lat, lng));
      if (errorField === "lat" || errorField === "lng") {
        setErrorField(null);
        setError(null);
      }
    },
    [errorField]
  );

  function removePin() {
    setDraft((d) => withoutPin(d));
    pinLockedRef.current = false;
  }

  async function save() {
    if (busy) return;
    setError(null);
    setErrorField(null);
    setMsg(null);
    const parsed = locationDraftToPayload(draft);
    if (!parsed.ok) {
      setError(t(parsed.errorKey));
      setErrorField(parsed.field);
      if (parsed.field === "lat" || parsed.field === "lng") setManualOpen(true);
      requestAnimationFrame(() => focusField(parsed.field));
      return;
    }
    setBusy(true);
    try {
      if (editingId) {
        const updated = await service.update(editingId, parsed.payload);
        onChange(locations.map((l) => (l.id === editingId ? updated : l)));
        setMsg(t(hasMapCoords(updated) ? "locationUpdated" : "locationUpdatedNoCoords"));
      } else {
        const created = await service.create(parsed.payload);
        onChange([...locations, created]);
        setMsg(t(hasMapCoords(created) ? "locationAdded" : "locationAddedNoCoords"));
      }
      cancelEdit();
    } catch (err) {
      setError(t(locationApiErrorKey(err as { status?: number; code?: string }, "save")));
    } finally {
      setBusy(false);
    }
  }

  async function onRemove(id: string) {
    if (!window.confirm(t("confirmRemoveLocation"))) return;
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      await service.remove(id);
      onChange(locations.filter((l) => l.id !== id));
      if (editingId === id) cancelEdit();
      setMsg(t("locationRemoved"));
    } catch (err) {
      setError(t(locationApiErrorKey(err as { status?: number; code?: string }, "remove")));
    } finally {
      setBusy(false);
    }
  }

  async function fillMyLocation() {
    if (!service.locate) return;
    setLocating(true);
    setError(null);
    setMsg(null);
    try {
      const res = await service.locate();
      if (res.status === "ok") {
        setDraft((d) => withPin(d, res.lat, res.lng));
        pinLockedRef.current = true;
        setMapFocus((k) => k + 1);
        clearCoordError();
        setMsg(t("locationGeoFilled"));
      } else {
        setError(t(res.status === "denied" ? "locationGeoDenied" : "locationGeoUnavailable"));
      }
    } catch {
      setError(t("locationGeoUnavailable"));
    } finally {
      setLocating(false);
    }
  }

  function onFieldKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      // Never let Enter submit a surrounding form (e.g. the profile form).
      e.preventDefault();
      void save();
    }
  }

  const field = (
    key: keyof LocationDraft,
    extra?: {
      required?: boolean;
      inputMode?: "decimal";
      placeholder?: string;
      autoComplete?: string;
      onBlur?: () => void;
    }
  ) => (
    <input
      data-field={key}
      value={draft[key]}
      aria-required={extra?.required || undefined}
      aria-invalid={errorField === key || undefined}
      inputMode={extra?.inputMode}
      placeholder={extra?.placeholder}
      autoComplete={extra?.autoComplete}
      onChange={(e) => {
        set(key, e.target.value);
        // Typed coordinates are a manual pin.
        if (key === "lat" || key === "lng") pinLockedRef.current = true;
      }}
      onBlur={extra?.onBlur}
      onKeyDown={onFieldKeyDown}
    />
  );

  const pin = draftPin(draft);

  const addressForMaps = draft.address.trim()
    ? mapsSearchUrl({
        id: "draft",
        doctorId: "",
        name: draft.name.trim(),
        address: draft.address.trim(),
        city: draft.city.trim() || undefined,
      })
    : null;

  return (
    <div className="locations-editor" ref={rootRef}>
      <h3 className="locations-editor-title">{t("practiceLocations")}</h3>
      <p className="muted small">{t("locationsEditorHint")}</p>

      {locations.length === 0 ? (
        <StatusMessage kind="empty">{t("noLocationsYet")}</StatusMessage>
      ) : (
        <ul className="location-edit-list">
          {locations.map((loc) => (
            <li key={loc.id} className="location-edit-item" data-location-id={loc.id}>
              <div>
                <strong>{loc.name}</strong>
                <div className="muted small">
                  {locationAddressLine(loc)}
                  {loc.phone ? ` · ${loc.phone}` : ""}
                </div>
                {!hasMapCoords(loc) && (
                  <div className="location-no-coords small">{t("locationNoCoordsBadge")}</div>
                )}
              </div>
              <div className="location-edit-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() => beginEdit(loc)}
                >
                  {t("edit")}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() => void onRemove(loc.id)}
                >
                  {t("remove")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div
        className="stack-form location-form"
        role="group"
        aria-labelledby="location-form-title"
      >
        <h4 id="location-form-title">{editingId ? t("editLocation") : t("addLocation")}</h4>
        <label>
          {t("locationName")}
          {field("name", { required: true })}
        </label>
        <label>
          {t("address")}
          {field("address", { required: true, autoComplete: "street-address", onBlur: onAddressBlur })}
        </label>
        <label>
          {t("locationCity")}
          {field("city", { autoComplete: "address-level2", onBlur: onAddressBlur })}
        </label>
        <label>
          {t("phone")}
          {field("phone")}
        </label>
        {service.geocode && <GeocodeStatus geo={geo} onPick={pickMatch} onRetry={() => query && void runGeocode(query, true)} />}
        <div className="location-map-block">
          <span className="location-map-label">{t("locationMapTitle")}</span>
          {mounted ? (
            <Suspense fallback={<div className="location-map location-map--loading">{t("locationMapLoading")}</div>}>
              <LocationMap
                pin={pin}
                focusKey={mapFocus}
                onPinChange={onPinChange}
                ariaLabel={t("locationMapAria")}
                pinTitle={t("pinDragTitle")}
              />
            </Suspense>
          ) : (
            <div className="location-map location-map--loading">{t("locationMapLoading")}</div>
          )}
          <p className="muted small location-map-hint">{t("locationMapHint")}</p>
          {!pin && <p className="small location-no-pin">{t("locationNoPinHint")}</p>}
        </div>
        <div className="location-coords-tools">
          {service.locate && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy || locating}
              onClick={() => void fillMyLocation()}
            >
              {locating ? t("loading") : t("useMyLocation")}
            </button>
          )}
          {pin && (
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={removePin}>
              {t("removePin")}
            </button>
          )}
        </div>
        <details
          className="location-manual-coords"
          open={manualOpen}
          onToggle={(e) => setManualOpen((e.currentTarget as HTMLDetailsElement).open)}
        >
          <summary className="small">{t("manualCoordsToggle")}</summary>
          <div className="location-coords-row">
            <label>
              {t("lat")}
              {field("lat", { inputMode: "decimal", placeholder: t("optional"), onBlur: () => setMapFocus((k) => k + 1) })}
            </label>
            <label>
              {t("lng")}
              {field("lng", { inputMode: "decimal", placeholder: t("optional"), onBlur: () => setMapFocus((k) => k + 1) })}
            </label>
          </div>
          <p className="muted small location-coords-hint">{t("locationCoordsHint")}</p>
          {addressForMaps && (
            <a href={addressForMaps} target="_blank" rel="noreferrer" className="small">
              {t("findOnGoogleMaps")}
            </a>
          )}
        </details>
        <div className="row-actions" style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-primary"
            data-action="save-location"
            disabled={busy}
            onClick={() => void save()}
          >
            {busy ? t("loading") : editingId ? t("saveLocation") : t("addLocation")}
          </button>
          {editingId && (
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={cancelEdit}>
              {t("cancel")}
            </button>
          )}
        </div>
      </div>

      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {msg && <StatusMessage kind="success">{msg}</StatusMessage>}
    </div>
  );
}

/** Geocoding status line. */
function GeocodeStatus({
  geo,
  onPick,
  onRetry,
}: {
  geo: GeoState;
  onPick: (m: GeocodeMatch) => void;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="geocode-status small" aria-live="polite">
      {geo.status === "loading" && <p className="muted">{t("geocodeSearching")}</p>}
      {geo.status === "placed" && <p className="geocode-ok">{t("geocodePlaced")}</p>}
      {geo.status === "none" && <p className="geocode-warn">{t("geocodeNone")}</p>}
      {geo.status === "error" && (
        <p className="geocode-warn">
          {t(geo.key)}{" "}
          <button type="button" className="link-button" onClick={onRetry}>
            {t("geocodeRetry")}
          </button>
        </p>
      )}
      {geo.status === "choices" && (
        <>
          <p>{t(geo.locked ? "geocodeChooseLocked" : "geocodeChoose")}</p>
          <ul className="geocode-choices">
            {geo.choices.map((m) => (
              <li key={`${m.lat},${m.lng},${m.label}`}>
                <button type="button" className="geocode-choice" onClick={() => onPick(m)}>
                  {m.label}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
