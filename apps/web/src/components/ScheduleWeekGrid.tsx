import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../api/client";
import { useI18n } from "../i18n/context";
import type { PracticeLocation } from "../types";
import { formatTime } from "../utils/formatTime";
import { StatusMessage } from "./StatusMessage";

const SLOT_MINUTES = 30;
const HOUR_START = 7; // 7:00
const HOUR_END = 20; // last slot ends at 20:00 → last start 19:30

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** Monday 00:00 UTC of the week containing `d`. */
export function startOfWeekMondayUTC(d: Date): Date {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = x.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  x.setUTCDate(x.getUTCDate() + diff);
  return x;
}

function addDaysUTC(d: Date, days: number): Date {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + days);
  return x;
}

function dateKeyUTC(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function slotStartISO(day: Date, hour: number, minute: number): string {
  const x = new Date(day);
  x.setUTCHours(hour, minute, 0, 0);
  return x.toISOString();
}

type CellState = "off" | "open" | "booked";

type Props = {
  token: string;
  locations: PracticeLocation[];
};

export function ScheduleWeekGrid({ token, locations }: Props) {
  const { t, lang } = useI18n();
  const [locationId, setLocationId] = useState(locations[0]?.id ?? "");
  const [weekStart, setWeekStart] = useState(() => startOfWeekMondayUTC(new Date()));
  const [enabled, setEnabled] = useState<Set<string>>(() => new Set());
  const [booked, setBooked] = useState<Set<string>>(() => new Set());
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!locationId && locations[0]?.id) setLocationId(locations[0].id);
    if (locationId && !locations.some((l) => l.id === locationId)) {
      setLocationId(locations[0]?.id ?? "");
    }
  }, [locations, locationId]);

  const weekEnd = useMemo(() => addDaysUTC(weekStart, 7), [weekStart]);
  const days = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDaysUTC(weekStart, i)),
    [weekStart]
  );

  const hourRows = useMemo(() => {
    const rows: { hour: number; minute: number; label: string }[] = [];
    for (let h = HOUR_START; h < HOUR_END; h++) {
      for (let m = 0; m < 60; m += SLOT_MINUTES) {
        if (h === HOUR_END - 1 && m + SLOT_MINUTES > 60) break;
        const label = formatTime(`${pad2(h)}:${pad2(m)}`, lang);
        rows.push({ hour: h, minute: m, label });
      }
    }
    return rows;
  }, [lang]);

  const load = useCallback(async () => {
    if (!token || !locationId) return;
    setLoading(true);
    setError(null);
    setMsg(null);
    try {
      const slots = await api.getMySlots(token, {
        locationId,
        from: weekStart.toISOString(),
        to: weekEnd.toISOString(),
      });
      const nextEnabled = new Set<string>();
      const nextBooked = new Set<string>();
      for (const s of slots) {
        const key = new Date(s.start).toISOString();
        if (s.status === "booked" || s.status === "blocked") {
          nextBooked.add(key);
          nextEnabled.add(key);
        } else if (s.status === "open" || s.available) {
          nextEnabled.add(key);
        }
      }
      setEnabled(nextEnabled);
      setBooked(nextBooked);
      setDirty(false);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t("errorGeneric"));
    } finally {
      setLoading(false);
    }
  }, [token, locationId, weekStart, weekEnd, t]);

  useEffect(() => {
    void load();
  }, [load]);

  function cellState(day: Date, hour: number, minute: number): CellState {
    const key = slotStartISO(day, hour, minute);
    if (booked.has(key)) return "booked";
    if (enabled.has(key)) return "open";
    return "off";
  }

  function toggleCell(day: Date, hour: number, minute: number) {
    const key = slotStartISO(day, hour, minute);
    if (booked.has(key)) return;
    setEnabled((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    setDirty(true);
    setMsg(null);
  }

  async function onSave() {
    if (!token || !locationId) return;
    setSaving(true);
    setError(null);
    setMsg(null);
    try {
      const result = await api.saveWeekAvailability(token, {
        locationId,
        weekStart: weekStart.toISOString(),
        enabledStarts: [...enabled],
      });
      setMsg(
        `${t("availabilitySaved")}: +${result.created} / −${result.deleted}`
      );
      setDirty(false);
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t("errorGeneric"));
    } finally {
      setSaving(false);
    }
  }

  const weekLabel = `${dateKeyUTC(weekStart)} – ${dateKeyUTC(addDaysUTC(weekStart, 6))}`;

  if (!locations.length) {
    return (
      <StatusMessage kind="empty">{t("scheduleNeedLocation")}</StatusMessage>
    );
  }

  const dayKeys = [
    "dayMon",
    "dayTue",
    "dayWed",
    "dayThu",
    "dayFri",
    "daySat",
    "daySun",
  ] as const;

  return (
    <div className="schedule-week">
      <div className="schedule-toolbar">
        {locations.length > 1 ? (
          <label className="schedule-loc">
            {t("location")}
            <select
              value={locationId}
              onChange={(e) => {
                setLocationId(e.target.value);
                setDirty(false);
              }}
            >
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} — {l.city}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p className="muted small">
            {t("location")}: <strong>{locations[0]?.name}</strong>
          </p>
        )}
        <div className="schedule-week-nav">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setWeekStart((w) => addDaysUTC(w, -7))}
          >
            ← {t("prevWeek")}
          </button>
          <span className="schedule-week-label">{weekLabel}</span>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setWeekStart((w) => addDaysUTC(w, 7))}
          >
            {t("nextWeek")} →
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setWeekStart(startOfWeekMondayUTC(new Date()))}
          >
            {t("thisWeek")}
          </button>
        </div>
      </div>

      <p className="muted small">{t("scheduleGridHint")}</p>

      {loading && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {msg && <StatusMessage kind="success">{msg}</StatusMessage>}

      <div className="schedule-grid-wrap">
        <table className="schedule-grid" aria-label={t("scheduleTitle")}>
          <thead>
            <tr>
              <th className="schedule-time-col">{t("hour")}</th>
              {days.map((d, i) => (
                <th key={dateKeyUTC(d)}>
                  <div>{t(dayKeys[i]!)}</div>
                  <div className="muted small">{dateKeyUTC(d).slice(5)}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {hourRows.map((row) => (
              <tr key={`${row.hour}-${row.minute}`}>
                <th className="schedule-time-col">{row.label}</th>
                {days.map((d) => {
                  const state = cellState(d, row.hour, row.minute);
                  return (
                    <td key={dateKeyUTC(d)}>
                      <button
                        type="button"
                        className={`schedule-cell schedule-cell--${state}`}
                        disabled={state === "booked" || loading}
                        aria-pressed={state !== "off"}
                        title={
                          state === "booked"
                            ? t("slotBookedLocked")
                            : state === "open"
                              ? t("slotEnabled")
                              : t("slotDisabled")
                        }
                        onClick={() => toggleCell(d, row.hour, row.minute)}
                      >
                        <span className="visually-hidden">
                          {row.label} {dateKeyUTC(d)}
                        </span>
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="schedule-legend">
        <span>
          <i className="schedule-swatch schedule-cell--open" /> {t("slotEnabled")}
        </span>
        <span>
          <i className="schedule-swatch schedule-cell--off" /> {t("slotDisabled")}
        </span>
        <span>
          <i className="schedule-swatch schedule-cell--booked" /> {t("slotBookedLocked")}
        </span>
      </div>

      <div className="row-actions" style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
        <button
          type="button"
          className="btn btn-primary"
          disabled={saving || loading || !dirty}
          onClick={() => void onSave()}
        >
          {saving ? t("loading") : t("saveAvailability")}
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={loading || !dirty}
          onClick={() => void load()}
        >
          {t("discardChanges")}
        </button>
      </div>
    </div>
  );
}
