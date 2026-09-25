import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../api/client";
import { useI18n } from "../i18n/context";
import type { PracticeLocation, ScheduleBlock, Slot } from "../types";
import { formatTime } from "../utils/formatTime";
import { findBlockForCell } from "../utils/scheduleBlocks";
import { locationOptionLabel } from "../utils/locationLabels";
import { StatusMessage } from "./StatusMessage";
import { PHONE_QUERY, useMediaQuery } from "../utils/useMediaQuery";
import {
  PHONE_VISIBLE_DAYS,
  dayWindowIndices,
  dayWindowStartFor,
  initialDayWindowStart,
} from "../utils/dayWindow";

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

type CellState = "off" | "open" | "booked" | "blocked";

type EditProps = {
  mode?: "edit";
  token: string;
  locations: PracticeLocation[];
  doctorId?: never;
  locationId?: never;
  onLocationIdChange?: never;
  selectedSlotId?: never;
  onSelectSlot?: never;
  hideLocationSelect?: never;
  compact?: boolean;
  /** Doctor-blocked time: shown striped and cannot be toggled open. */
  blocks?: ScheduleBlock[];
  /** Change to force a reload (e.g. after bookings were cancelled). */
  reloadKey?: number;
};

type BookProps = {
  mode: "book";
  doctorId: string;
  locations: PracticeLocation[];
  /** Controlled location filter (e.g. profile `activeLocId`). */
  locationId?: string;
  onLocationIdChange?: (id: string) => void;
  selectedSlotId?: string;
  onSelectSlot?: (slot: Slot) => void;
  /** Hide internal location dropdown when parent already shows one. */
  hideLocationSelect?: boolean;
  compact?: boolean;
  token?: never;
  blocks?: never;
  reloadKey?: never;
};

export type ScheduleWeekGridProps = EditProps | BookProps;

export function ScheduleWeekGrid(props: ScheduleWeekGridProps) {
  const mode = props.mode ?? "edit";
  const { locations, compact } = props;
  const { t, lang } = useI18n();

  const controlledLoc =
    mode === "book" ? (props as BookProps).locationId : undefined;
  const [internalLocId, setInternalLocId] = useState(
    controlledLoc || locations[0]?.id || ""
  );
  const locationId = controlledLoc || internalLocId;

  const [weekStart, setWeekStart] = useState(() => startOfWeekMondayUTC(new Date()));
  /** Phones show a few days at a time (day strip switches); desktop shows the whole week. */
  const isPhone = useMediaQuery(PHONE_QUERY);
  const [dayStart, setDayStart] = useState(() =>
    initialDayWindowStart(startOfWeekMondayUTC(new Date()).getTime(), Date.now())
  );
  useEffect(() => {
    setDayStart(initialDayWindowStart(weekStart.getTime(), Date.now()));
  }, [weekStart]);
  const [enabled, setEnabled] = useState<Set<string>>(() => new Set());
  const [booked, setBooked] = useState<Set<string>>(() => new Set());
  /** Map slot-start ISO → Slot (book mode). */
  const [openByStart, setOpenByStart] = useState<Map<string, Slot>>(() => new Map());
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (controlledLoc) {
      setInternalLocId(controlledLoc);
      return;
    }
    if (!internalLocId && locations[0]?.id) setInternalLocId(locations[0].id);
    if (internalLocId && !locations.some((l) => l.id === internalLocId)) {
      setInternalLocId(locations[0]?.id ?? "");
    }
  }, [locations, controlledLoc, internalLocId]);

  function setLocationId(next: string) {
    setInternalLocId(next);
    setDirty(false);
    if (mode === "book") {
      (props as BookProps).onLocationIdChange?.(next);
    }
  }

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

  const editToken = mode === "edit" ? (props as EditProps).token : "";
  const bookDoctorId = mode === "book" ? (props as BookProps).doctorId : "";
  const blocks = mode === "edit" ? (props as EditProps).blocks ?? [] : [];
  const reloadKey = mode === "edit" ? (props as EditProps).reloadKey ?? 0 : 0;

  const load = useCallback(async () => {
    if (!locationId) return;
    if (mode === "edit" && !editToken) return;
    if (mode === "book" && !bookDoctorId) return;

    setLoading(true);
    setError(null);
    setMsg(null);
    try {
      if (mode === "edit") {
        const slots = await api.getMySlots(editToken, {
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
        setOpenByStart(new Map());
        setDirty(false);
      } else {
        const slots = await api.getSlots(bookDoctorId, {
          locationId,
          from: weekStart.toISOString(),
          to: weekEnd.toISOString(),
        });
        const nextOpen = new Map<string, Slot>();
        const nextEnabled = new Set<string>();
        for (const s of slots) {
          if (s.status && s.status !== "open") continue;
          if (s.available === false) continue;
          const key = new Date(s.start).toISOString();
          nextOpen.set(key, s);
          nextEnabled.add(key);
        }
        setOpenByStart(nextOpen);
        setEnabled(nextEnabled);
        setBooked(new Set());
        setDirty(false);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t("errorGeneric"));
    } finally {
      setLoading(false);
    }
    // reloadKey: parent bumps it when bookings / blocks change.
  }, [mode, editToken, bookDoctorId, locationId, weekStart, weekEnd, t, reloadKey]);

  useEffect(() => {
    void load();
  }, [load]);

  function blockAt(day: Date, hour: number, minute: number): ScheduleBlock | undefined {
    if (mode !== "edit" || !blocks.length) return undefined;
    return findBlockForCell(blocks, locationId, slotStartISO(day, hour, minute), SLOT_MINUTES);
  }

  function cellState(day: Date, hour: number, minute: number): CellState {
    const key = slotStartISO(day, hour, minute);
    if (booked.has(key)) return "booked";
    if (blockAt(day, hour, minute)) return "blocked";
    if (enabled.has(key)) return "open";
    return "off";
  }

  function toggleCell(day: Date, hour: number, minute: number) {
    if (mode !== "edit") return;
    const key = slotStartISO(day, hour, minute);
    if (booked.has(key)) return;
    // Blocked time cannot be toggled open (unblock it first).
    if (blockAt(day, hour, minute)) return;
    setEnabled((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    setDirty(true);
    setMsg(null);
  }

  function selectOpenCell(day: Date, hour: number, minute: number) {
    if (mode !== "book") return;
    const key = slotStartISO(day, hour, minute);
    const slot = openByStart.get(key);
    if (!slot) return;
    (props as BookProps).onSelectSlot?.(slot);
  }

  async function onSave() {
    if (mode !== "edit" || !locationId || !editToken) return;
    const token = editToken;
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
      <StatusMessage kind="empty">
        {mode === "book" ? t("noSlotsHere") : t("scheduleNeedLocation")}
      </StatusMessage>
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

  const hideLoc =
    mode === "book" &&
    ((props as BookProps).hideLocationSelect || locations.length <= 1);

  const selectedSlotId =
    mode === "book" ? (props as BookProps).selectedSlotId : undefined;

  const openCount = enabled.size;
  const visibleIdx = isPhone
    ? dayWindowIndices(dayStart, PHONE_VISIBLE_DAYS)
    : days.map((_, i) => i);
  const visibleDays = visibleIdx.map((i) => ({ d: days[i]!, i }));
  // Open (book) / enabled (edit) slots per weekday, for the phone day strip.
  const openCountByDay = days.map((d) => {
    const key = dateKeyUTC(d);
    let n = 0;
    for (const k of enabled) if (k.startsWith(key) && !booked.has(k)) n++;
    return n;
  });
  const wrapClass = [
    "schedule-week",
    mode === "book" ? "schedule-week--book" : "schedule-week--edit",
    compact ? "schedule-week--compact" : "",
    isPhone ? "schedule-week--phone" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={wrapClass}>
      <div className="schedule-toolbar">
        {!hideLoc && locations.length > 1 ? (
          <label className="schedule-loc">
            {t("location")}
            <select
              value={locationId}
              onChange={(e) => setLocationId(e.target.value)}
            >
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {locationOptionLabel(l)}
                </option>
              ))}
            </select>
          </label>
        ) : mode === "edit" ? (
          <p className="muted small">
            {t("location")}: <strong>{locations[0]?.name}</strong>
          </p>
        ) : null}
        <div className="schedule-week-nav">
          <button
            type="button"
            className="btn btn-secondary schedule-prev-week"
            aria-label={t("prevWeek")}
            onClick={() => setWeekStart((w) => addDaysUTC(w, -7))}
          >
            <span aria-hidden>←</span>
            <span className="schedule-nav-text">{t("prevWeek")}</span>
          </button>
          <span className="schedule-week-label">{weekLabel}</span>
          <button
            type="button"
            className="btn btn-secondary schedule-next-week"
            aria-label={t("nextWeek")}
            onClick={() => setWeekStart((w) => addDaysUTC(w, 7))}
          >
            <span className="schedule-nav-text">{t("nextWeek")}</span>
            <span aria-hidden>→</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary schedule-this-week"
            onClick={() => setWeekStart(startOfWeekMondayUTC(new Date()))}
          >
            {t("thisWeek")}
          </button>
        </div>
      </div>

      <p className="muted small">
        {mode === "book" ? t("scheduleBookHint") : t("scheduleGridHint")}
      </p>

      {loading && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {msg && <StatusMessage kind="success">{msg}</StatusMessage>}

      {mode === "book" && !loading && openCount === 0 && !error ? (
        <StatusMessage kind="empty">{t("noSlotsHere")}</StatusMessage>
      ) : null}

      {isPhone ? (
        <div className="schedule-day-strip" role="group" aria-label={t("pickDay")}>
          {days.map((d, i) => {
            const shown = visibleIdx.includes(i);
            const count = openCountByDay[i] ?? 0;
            return (
              <button
                key={dateKeyUTC(d)}
                type="button"
                className={`schedule-day-pill${shown ? " is-shown" : ""}${
                  count > 0 ? " has-slots" : ""
                }`}
                aria-pressed={shown}
                aria-label={`${t(dayKeys[i]!)} ${dateKeyUTC(d)}${
                  count > 0 ? ` · ${count}` : ""
                }`}
                onClick={() => setDayStart(dayWindowStartFor(i, PHONE_VISIBLE_DAYS))}
              >
                <span className="schedule-day-pill__dow">{t(dayKeys[i]!)}</span>
                <span className="schedule-day-pill__date">{d.getUTCDate()}</span>
                <span className="schedule-day-pill__dot" aria-hidden />
              </button>
            );
          })}
        </div>
      ) : null}

      <div className={`schedule-grid-wrap${isPhone ? " schedule-grid-wrap--days" : ""}`}>
        <table
          className="schedule-grid"
          aria-label={mode === "book" ? t("pickSlot") : t("scheduleTitle")}
        >
          <thead>
            <tr>
              <th className="schedule-time-col">{t("hour")}</th>
              {visibleDays.map(({ d, i }) => (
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
                {visibleDays.map(({ d }) => {
                  const state = cellState(d, row.hour, row.minute);
                  const key = slotStartISO(d, row.hour, row.minute);
                  const slot = openByStart.get(key);
                  const isSelected =
                    mode === "book" &&
                    Boolean(selectedSlotId && slot && slot.id === selectedSlotId);

                  if (mode === "book") {
                    const canBook = state === "open" && Boolean(slot);
                    return (
                      <td key={dateKeyUTC(d)}>
                        <button
                          type="button"
                          className={`schedule-cell schedule-cell--${state}${
                            isSelected ? " schedule-cell--selected" : ""
                          }`}
                          disabled={!canBook || loading}
                          aria-pressed={isSelected}
                          title={
                            canBook
                              ? t("slotBookable")
                              : t("slotDisabled")
                          }
                          onClick={() => selectOpenCell(d, row.hour, row.minute)}
                        >
                          <span className="visually-hidden">
                            {row.label} {dateKeyUTC(d)}
                          </span>
                        </button>
                      </td>
                    );
                  }

                  const blk = blockAt(d, row.hour, row.minute);
                  const blockTitle = blk
                    ? `${t("slotBlocked")}${blk.note ? ` — ${blk.note}` : ""}`
                    : "";
                  return (
                    <td key={dateKeyUTC(d)}>
                      <button
                        type="button"
                        className={`schedule-cell schedule-cell--${state}${
                          blk && state === "booked" ? " schedule-cell--booked-in-block" : ""
                        }`}
                        disabled={state === "booked" || state === "blocked" || loading}
                        aria-pressed={state === "open" || state === "booked"}
                        title={
                          state === "booked"
                            ? blk
                              ? `${t("slotBookedInBlock")}${blk.note ? ` — ${blk.note}` : ""}`
                              : t("slotBookedLocked")
                            : state === "blocked"
                              ? blockTitle
                              : state === "open"
                                ? t("slotEnabled")
                                : t("slotDisabled")
                        }
                        onClick={() => toggleCell(d, row.hour, row.minute)}
                      >
                        <span className="visually-hidden">
                          {row.label} {dateKeyUTC(d)}
                          {blk ? ` ${blockTitle}` : ""}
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
          <i className="schedule-swatch schedule-cell--open" />{" "}
          {mode === "book" ? t("slotBookable") : t("slotEnabled")}
        </span>
        <span>
          <i className="schedule-swatch schedule-cell--off" /> {t("slotDisabled")}
        </span>
        {mode === "edit" ? (
          <span>
            <i className="schedule-swatch schedule-cell--booked" />{" "}
            {t("slotBookedLocked")}
          </span>
        ) : null}
        {mode === "edit" ? (
          <span>
            <i className="schedule-swatch schedule-cell--blocked" /> {t("slotBlocked")}
          </span>
        ) : null}
        {mode === "book" ? (
          <span>
            <i className="schedule-swatch schedule-cell--selected" />{" "}
            {t("slotSelected")}
          </span>
        ) : null}
      </div>

      {mode === "edit" ? (
        <div
          className={`row-actions schedule-actions${dirty ? " is-dirty" : ""}`}
          style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}
        >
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
      ) : null}
    </div>
  );
}
