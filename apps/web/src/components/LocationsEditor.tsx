import { useState, type FormEvent } from "react";
import { api, ApiError } from "../api/client";
import { useI18n } from "../i18n/context";
import type { PracticeLocation } from "../types";
import { StatusMessage } from "./StatusMessage";
import { locationAddressLine } from "../utils/locationLabels";

type Props = {
  token: string;
  locations: PracticeLocation[];
  onChange: (locations: PracticeLocation[]) => void;
};

type Draft = {
  name: string;
  address: string;
  city: string;
  phone: string;
  lat: string;
  lng: string;
};

const emptyDraft = (): Draft => ({
  name: "",
  address: "",
  city: "",
  phone: "",
  lat: "",
  lng: "",
});

export function LocationsEditor({ token, locations, onChange }: Props) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  function beginEdit(loc: PracticeLocation) {
    setEditingId(loc.id);
    setDraft({
      name: loc.name,
      address: loc.address,
      city: loc.city ?? "",
      phone: loc.phone ?? "",
      lat: loc.lat != null ? String(loc.lat) : "",
      lng: loc.lng != null ? String(loc.lng) : "",
    });
    setError(null);
    setMsg(null);
  }

  function cancelEdit() {
    setEditingId(null);
    setDraft(emptyDraft());
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setBusy(true);
    setError(null);
    setMsg(null);
    const payload = {
      name: draft.name.trim(),
      address: draft.address.trim(),
      // Optional: the address + map pin locate the consultorio ("" clears it).
      city: draft.city.trim(),
      phone: draft.phone.trim() || undefined,
      lat: draft.lat.trim() === "" ? undefined : Number(draft.lat),
      lng: draft.lng.trim() === "" ? undefined : Number(draft.lng),
    };
    try {
      if (editingId) {
        const updated = await api.updateMyLocation(editingId, payload, token);
        onChange(locations.map((l) => (l.id === editingId ? updated : l)));
        setMsg(t("locationUpdated"));
      } else {
        const created = await api.createMyLocation(payload, token);
        onChange([...locations, created]);
        setMsg(t("locationAdded"));
      }
      cancelEdit();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setBusy(false);
    }
  }

  async function onRemove(id: string) {
    if (!token) return;
    if (!window.confirm(t("confirmRemoveLocation"))) return;
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      await api.deleteMyLocation(id, token);
      onChange(locations.filter((l) => l.id !== id));
      if (editingId === id) cancelEdit();
      setMsg(t("locationRemoved"));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="locations-editor">
      <h3 className="locations-editor-title">{t("practiceLocations")}</h3>
      <p className="muted small">{t("locationsEditorHint")}</p>

      {locations.length === 0 ? (
        <StatusMessage kind="empty">{t("noLocationsYet")}</StatusMessage>
      ) : (
        <ul className="location-edit-list">
          {locations.map((loc) => (
            <li key={loc.id} className="location-edit-item">
              <div>
                <strong>{loc.name}</strong>
                <div className="muted small">
                  {locationAddressLine(loc)}
                  {loc.phone ? ` · ${loc.phone}` : ""}
                </div>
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

      <form className="stack-form location-form" onSubmit={(e) => void onSubmit(e)}>
        <h4>{editingId ? t("editLocation") : t("addLocation")}</h4>
        <label>
          {t("locationName")}
          <input
            required
            value={draft.name}
            onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
          />
        </label>
        <label>
          {t("address")}
          <input
            required
            value={draft.address}
            onChange={(e) => setDraft((d) => ({ ...d, address: e.target.value }))}
          />
        </label>
        <label>
          {t("locationCity")}
          <input
            value={draft.city}
            autoComplete="address-level2"
            onChange={(e) => setDraft((d) => ({ ...d, city: e.target.value }))}
          />
        </label>
        <label>
          {t("phone")}
          <input
            value={draft.phone}
            onChange={(e) => setDraft((d) => ({ ...d, phone: e.target.value }))}
          />
        </label>
        <div className="location-coords-row">
          <label>
            {t("lat")}
            <input
              inputMode="decimal"
              placeholder={t("optional")}
              value={draft.lat}
              onChange={(e) => setDraft((d) => ({ ...d, lat: e.target.value }))}
            />
          </label>
          <label>
            {t("lng")}
            <input
              inputMode="decimal"
              placeholder={t("optional")}
              value={draft.lng}
              onChange={(e) => setDraft((d) => ({ ...d, lng: e.target.value }))}
            />
          </label>
        </div>
        <div className="row-actions" style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? t("loading") : editingId ? t("saveLocation") : t("addLocation")}
          </button>
          {editingId && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={cancelEdit}
            >
              {t("cancel")}
            </button>
          )}
        </div>
      </form>

      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {msg && <StatusMessage kind="success">{msg}</StatusMessage>}
    </div>
  );
}
