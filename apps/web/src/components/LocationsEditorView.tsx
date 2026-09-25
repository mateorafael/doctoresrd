import { useRef, useState, type KeyboardEvent } from "react";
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

export type LocationService = {
  create: (payload: LocationPayload) => Promise<PracticeLocation>;
  update: (id: string, payload: LocationPayload) => Promise<PracticeLocation>;
  remove: (id: string) => Promise<unknown>;
  /** Browser geolocation (optional helper to fill the coordinates). */
  locate?: () => Promise<
    { status: "ok"; lat: number; lng: number } | { status: "denied" | "unavailable" | "unsupported" }
  >;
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

  function beginEdit(loc: PracticeLocation) {
    setEditingId(loc.id);
    setDraft(locationDraftFrom(loc));
    setError(null);
    setErrorField(null);
    setMsg(null);
    requestAnimationFrame(() => focusField("name"));
  }

  function cancelEdit() {
    setEditingId(null);
    setDraft(emptyLocationDraft());
    setErrorField(null);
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
      focusField(parsed.field);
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
        setDraft((d) => ({ ...d, lat: res.lat.toFixed(6), lng: res.lng.toFixed(6) }));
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

  const field = (key: keyof LocationDraft, extra?: { required?: boolean; inputMode?: "decimal"; placeholder?: string; autoComplete?: string }) => (
    <input
      data-field={key}
      value={draft[key]}
      aria-required={extra?.required || undefined}
      aria-invalid={errorField === key || undefined}
      inputMode={extra?.inputMode}
      placeholder={extra?.placeholder}
      autoComplete={extra?.autoComplete}
      onChange={(e) => set(key, e.target.value)}
      onKeyDown={onFieldKeyDown}
    />
  );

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
          {field("address", { required: true, autoComplete: "street-address" })}
        </label>
        <label>
          {t("locationCity")}
          {field("city", { autoComplete: "address-level2" })}
        </label>
        <label>
          {t("phone")}
          {field("phone")}
        </label>
        <div className="location-coords-row">
          <label>
            {t("lat")}
            {field("lat", { inputMode: "decimal", placeholder: t("optional") })}
          </label>
          <label>
            {t("lng")}
            {field("lng", { inputMode: "decimal", placeholder: t("optional") })}
          </label>
        </div>
        <p className="muted small location-coords-hint">{t("locationCoordsHint")}</p>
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
          {addressForMaps && (
            <a href={addressForMaps} target="_blank" rel="noreferrer" className="small">
              {t("findOnGoogleMaps")}
            </a>
          )}
        </div>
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
