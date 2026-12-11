/**
 * Weekly agenda grid (open, booked, blocked cells).
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { formatCedulaTyping } from "../utils/cedulaInput";
import { api, ApiError } from "../api/client";
import { useI18n } from "../i18n/context";
import type { Booking, PracticeLocation, ScheduleBlock, Slot } from "../types";
import {
  SLOT_MINUTES,
  countByGridDay,
  currentGridWeekStart,
  gridCellStartIso,
  gridRows,
  gridWeek,
  shiftGridWeek,
  slotCellKey,
} from "../utils/scheduleGrid";
import { drDateKey, drDayStart, drWeekStartMonday } from "../utils/drTime";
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

/** Book mode: a cell whose start (DR time ISO instant) is now or earlier is no longer bookable. */
export function isPastCell(startIso: string, now: number = Date.now()): boolean {
  const ms = Date.parse(startIso);
  return Number.isFinite(ms) && ms <= now;
}

/** State of a cell. */
export type CellState = "off" | "open" | "booked" | "blocked";

/** What the doctor clicked in the inline calendar (agenda mode). */
export type AgendaCell = {
  /** Slot start (UTC ISO). */
  start: string;
  end: string;
  /** Dominican calendar day, YYYY-MM-DD. */
  day: string;
  /** Row label, e.g. "9:00 a. m.". */
  label: string;
  state: CellState;
  locationId: string;
  /** Saved open/booked slot at this time, if any. */
  slotId?: string;
  booking?: Booking;
  block?: ScheduleBlock;
  /** Turn this half hour on/off and save the week right away. */
  toggleAvailability: () => Promise<void>;
};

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
  /** Bookings to show by name in the cells (inline calendar). */
  bookings?: Booking[];
  /** When set, clicking a cell opens the agenda panel instead of toggling it. */
  onCellAction?: (cell: AgendaCell) => void;
  /** Jump to the week / day of this instant (deep link to an appointment). */
  focusStart?: string | null;
  /** Highlight this cell (slot start ISO). */
  selectedKey?: string | null;
  /** Location to show (e.g. the deep-linked appointment's consultorio). */
  focusLocationId?: string | null;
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
  bookings?: never;
  onCellAction?: never;
  focusStart?: never;
  selectedKey?: never;
  focusLocationId?: never;
};

type ScheduleWeekGridProps = EditProps | BookProps;

/** Grid component. */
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

  /**
   * Monday (YYYY-MM-DD) of the shown week. Days, rows and cells are Dominican
   * wall-clock time whatever the browser's zone; cell keys are UTC instants.
   */
  const [weekStart, setWeekStart] = useState(() => currentGridWeekStart());
  /** Phones show a few days at a time (day strip switches); desktop shows the whole week. */
  const isPhone = useMediaQuery(PHONE_QUERY);
  const [dayStart, setDayStart] = useState(() =>
    initialDayWindowStart(drDayStart(currentGridWeekStart()).getTime(), Date.now())
  );
  useEffect(() => {
    setDayStart(initialDayWindowStart(drDayStart(weekStart).getTime(), Date.now()));
  }, [weekStart]);
  const [enabled, setEnabled] = useState<Set<string>>(() => new Set());
  const [booked, setBooked] = useState<Set<string>>(() => new Set());
  /** Map slot-start ISO → Slot (book mode). */
  const [openByStart, setOpenByStart] = useState<Map<string, Slot>>(() => new Map());
  const [dirty, setDirty] = useState(false);
  /** Edit mode: saved slot id per cell start (agenda actions need it). */
  const [slotIdByKey, setSlotIdByKey] = useState<Map<string, string>>(() => new Map());
  const agendaEnabled = mode === "edit" && Boolean((props as EditProps).onCellAction);
  /** "agenda": a click opens the appointment panel; "availability": a click toggles the cell. */
  const [interaction, setInteraction] = useState<"agenda" | "availability">("agenda");
  const agendaClicks = agendaEnabled && interaction === "agenda";
  const [view, setView] = useState<"week" | "day">("week");
  const [dayIdx, setDayIdx] = useState(() => {
    const today = drDateKey(new Date());
    const i = gridWeek(currentGridWeekStart()).days.indexOf(today);
    return i >= 0 ? i : 0;
  });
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

  const week = useMemo(() => gridWeek(weekStart), [weekStart]);
  const days = week.days;

  const hourRows = useMemo(() => gridRows(lang), [lang]);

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
          from: week.from,
          to: week.to,
        });
        const nextEnabled = new Set<string>();
        const nextBooked = new Set<string>();
        const nextIds = new Map<string, string>();
        for (const s of slots) {
          const key = slotCellKey(s.start);
          if (!key) continue;
          if (s.id) nextIds.set(key, s.id);
          if (s.status === "booked" || s.status === "blocked") {
            nextBooked.add(key);
            nextEnabled.add(key);
          } else if (s.status === "open" || s.available) {
            nextEnabled.add(key);
          }
        }
        setEnabled(nextEnabled);
        setBooked(nextBooked);
        setSlotIdByKey(nextIds);
        setOpenByStart(new Map());
        setDirty(false);
      } else {
        const slots = await api.getSlots(bookDoctorId, {
          locationId,
          from: week.from,
          to: week.to,
        });
        const nextOpen = new Map<string, Slot>();
        const nextEnabled = new Set<string>();
        for (const s of slots) {
          if (s.status && s.status !== "open") continue;
          if (s.available === false) continue;
          const key = slotCellKey(s.start);
          if (!key) continue;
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
    // reloadKey: parent bumps it when bookings / blocks change, so it must re-create the loader.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, editToken, bookDoctorId, locationId, week, t, reloadKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const focusStart = mode === "edit" ? (props as EditProps).focusStart ?? null : null;
  const focusLocationId = mode === "edit" ? (props as EditProps).focusLocationId ?? null : null;
  useEffect(() => {
    if (!focusStart) return;
    const ws = drWeekStartMonday(focusStart);
    setWeekStart(ws);
    const i = gridWeek(ws).days.indexOf(drDateKey(focusStart));
    if (i >= 0) setDayIdx(i);
  }, [focusStart]);
  useEffect(() => {
    if (focusLocationId && locations.some((l) => l.id === focusLocationId)) {
      setInternalLocId(focusLocationId);
    }
  }, [focusLocationId, locations]);

  const agendaBookings = mode === "edit" ? (props as EditProps).bookings : undefined;
  const bookingByKey = useMemo(() => {
    const m = new Map<string, Booking>();
    for (const b of agendaBookings ?? []) {
      if (b.status === "cancelled" || b.locationId !== locationId) continue;
      const k = slotCellKey(b.start);
      if (k) m.set(k, b);
    }
    return m;
  }, [agendaBookings, locationId]);
  const selectedKey = mode === "edit" ? (props as EditProps).selectedKey ?? null : null;

  async function quickToggle(key: string) {
    if (mode !== "edit" || !editToken || !locationId) return;
    const next = new Set(enabled);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setSaving(true);
    setError(null);
    try {
      await api.saveWeekAvailability(editToken, { locationId, weekStart, enabledStarts: [...next] });
      await load();
      setMsg(t("availabilitySaved"));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t("errorGeneric"));
    } finally {
      setSaving(false);
    }
  }

  function openAgendaCell(day: string, hour: number, minute: number, label: string) {
    const cb = (props as EditProps).onCellAction;
    if (!cb) return;
    const key = gridCellStartIso(day, hour, minute);
    cb({
      start: key,
      end: new Date(new Date(key).getTime() + SLOT_MINUTES * 60000).toISOString(),
      day,
      label,
      state: cellState(day, hour, minute),
      locationId,
      slotId: slotIdByKey.get(key),
      booking: bookingByKey.get(key),
      block: blockAt(day, hour, minute),
      toggleAvailability: () => quickToggle(key),
    });
  }

  function blockAt(day: string, hour: number, minute: number): ScheduleBlock | undefined {
    if (mode !== "edit" || !blocks.length) return undefined;
    return findBlockForCell(blocks, locationId, gridCellStartIso(day, hour, minute), SLOT_MINUTES);
  }

  function cellState(day: string, hour: number, minute: number): CellState {
    const key = gridCellStartIso(day, hour, minute);
    if (booked.has(key)) return "booked";
    if (blockAt(day, hour, minute)) return "blocked";
    if (enabled.has(key)) return mode === "book" && isPastCell(key) ? "off" : "open";
    return "off";
  }

  function toggleCell(day: string, hour: number, minute: number) {
    if (mode !== "edit") return;
    const key = gridCellStartIso(day, hour, minute);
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

  function selectOpenCell(day: string, hour: number, minute: number) {
    if (mode !== "book") return;
    const key = gridCellStartIso(day, hour, minute);
    const slot = openByStart.get(key);
    if (!slot || isPastCell(key)) return;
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
        // Dominican calendar Monday; the API syncs Mon 00:00 – next Mon 00:00 DR time.
        weekStart,
        enabledStarts: [...enabled],
      });
      setDirty(false);
      // Reload first: load() clears the message, which hid "Horario guardado" at once.
      await load();
      setMsg(
        `${t("availabilitySaved")}: +${result.created} / −${result.deleted}`
      );
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t("errorGeneric"));
    } finally {
      setSaving(false);
    }
  }

  const weekLabel = `${days[0]} – ${days[6]}`;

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
  const dayView = mode === "edit" && view === "day";
  const visibleIdx = dayView
    ? [dayIdx]
    : isPhone
      ? dayWindowIndices(dayStart, PHONE_VISIBLE_DAYS)
      : days.map((_, i) => i);
  const visibleDays = visibleIdx.map((i) => ({ d: days[i]!, i }));
  // Open (book) / enabled (edit) slots per weekday, for the phone day strip.
  const openCountByDay = countByGridDay(days, enabled, booked);
  const wrapClass = [
    "schedule-week",
    mode === "book" ? "schedule-week--book" : "schedule-week--edit",
    compact ? "schedule-week--compact" : "",
    isPhone ? "schedule-week--phone" : "",
    dayView ? "schedule-week--day" : "",
    agendaClicks ? "schedule-week--agenda" : "",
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
            onClick={() => setWeekStart((w) => shiftGridWeek(w, -1))}
          >
            <span aria-hidden>←</span>
            <span className="schedule-nav-text">{t("prevWeek")}</span>
          </button>
          <span className="schedule-week-label">{weekLabel}</span>
          <button
            type="button"
            className="btn btn-secondary schedule-next-week"
            aria-label={t("nextWeek")}
            onClick={() => setWeekStart((w) => shiftGridWeek(w, 1))}
          >
            <span className="schedule-nav-text">{t("nextWeek")}</span>
            <span aria-hidden>→</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary schedule-this-week"
            onClick={() => setWeekStart(currentGridWeekStart())}
          >
            {t("thisWeek")}
          </button>
        </div>
        {mode === "edit" ? (
          <div className="agenda-toggles">
            <div className="segmented" role="group" aria-label={t("agendaViewLabel")}>
              <button type="button" className={view === "week" ? "is-active" : ""} aria-pressed={view === "week"} onClick={() => setView("week")}>
                {t("agendaWeek")}
              </button>
              <button type="button" className={view === "day" ? "is-active" : ""} aria-pressed={view === "day"} onClick={() => setView("day")}>
                {t("agendaDay")}
              </button>
            </div>
            {agendaEnabled ? (
              <div className="segmented" role="group" aria-label={t("agendaClickLabel")}>
                <button type="button" className={interaction === "agenda" ? "is-active" : ""} aria-pressed={interaction === "agenda"} onClick={() => setInteraction("agenda")} data-testid="agenda-mode-appointments">
                  {t("agendaModeAppointments")}
                </button>
                <button type="button" className={interaction === "availability" ? "is-active" : ""} aria-pressed={interaction === "availability"} onClick={() => setInteraction("availability")} data-testid="agenda-mode-availability">
                  {t("agendaModeAvailability")}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <p className="muted small">
        {mode === "book" ? t("scheduleBookHint") : agendaClicks ? t("agendaHint") : t("scheduleGridHint")}
      </p>

      {loading && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {msg && <StatusMessage kind="success">{msg}</StatusMessage>}

      {mode === "book" && !loading && openCount === 0 && !error ? (
        <StatusMessage kind="empty">{t("noSlotsHere")}</StatusMessage>
      ) : null}

      {isPhone || dayView ? (
        <div className="schedule-day-strip" role="group" aria-label={t("pickDay")}>
          {days.map((d, i) => {
            const shown = visibleIdx.includes(i);
            const count = openCountByDay[i] ?? 0;
            return (
              <button
                key={d}
                type="button"
                className={`schedule-day-pill${shown ? " is-shown" : ""}${
                  count > 0 ? " has-slots" : ""
                }`}
                aria-pressed={shown}
                aria-label={`${t(dayKeys[i]!)} ${d}${
                  count > 0 ? ` · ${count}` : ""
                }`}
                onClick={() => {
                  setDayIdx(i);
                  setDayStart(dayWindowStartFor(i, PHONE_VISIBLE_DAYS));
                }}
              >
                <span className="schedule-day-pill__dow">{t(dayKeys[i]!)}</span>
                <span className="schedule-day-pill__date">{Number(d.slice(8, 10))}</span>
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
                <th key={d}>
                  <div>{t(dayKeys[i]!)}</div>
                  <div className="muted small">{d.slice(5)}</div>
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
                  const key = gridCellStartIso(d, row.hour, row.minute);
                  const slot = openByStart.get(key);
                  const isSelected =
                    mode === "book" &&
                    Boolean(selectedSlotId && slot && slot.id === selectedSlotId);

                  if (mode === "book") {
                    const canBook = state === "open" && Boolean(slot);
                    return (
                      <td key={d}>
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
                            {row.label} {d}
                          </span>
                        </button>
                      </td>
                    );
                  }

                  const blk = blockAt(d, row.hour, row.minute);
                  const blockTitle = blk
                    ? `${t("slotBlocked")}${blk.note ? ` — ${blk.note}` : ""}`
                    : "";
                  const bk = bookingByKey.get(key);
                  const bkCed = bk?.cedula ? formatCedulaTyping(bk.cedula) : "";
                  const bkLabel = bk ? (dayView ? `${bk.patientName}${bkCed ? ` · ${bkCed}` : ""} · ${bk.phone}` : bk.patientName.split(" ")[0]) : "";
                  return (
                    <td key={d}>
                      <button
                        type="button"
                        className={`schedule-cell schedule-cell--${state}${
                          blk && state === "booked" ? " schedule-cell--booked-in-block" : ""
                        }${selectedKey === key ? " schedule-cell--selected" : ""}${bk ? " has-label" : ""}`}
                        disabled={agendaClicks ? loading || saving : state === "booked" || state === "blocked" || loading}
                        data-start={key}
                        aria-pressed={state === "open" || state === "booked"}
                        title={
                          state === "booked" && bk
                            ? `${bk.patientName}${bkCed ? ` · Cédula ${bkCed}` : ""}`
                            : state === "booked"
                            ? blk
                              ? `${t("slotBookedInBlock")}${blk.note ? ` — ${blk.note}` : ""}`
                              : t("slotBookedLocked")
                            : state === "blocked"
                              ? blockTitle
                              : state === "open"
                                ? t("slotEnabled")
                                : t("slotDisabled")
                        }
                        onClick={() =>
                          agendaClicks
                            ? openAgendaCell(d, row.hour, row.minute, row.label)
                            : toggleCell(d, row.hour, row.minute)
                        }
                      >
                        {bkLabel ? <span className="schedule-cell__label">{bkLabel}</span> : null}
                        {dayView && !bk && blk ? <span className="schedule-cell__label">{blk.note || t("slotBlocked")}</span> : null}
                        <span className="visually-hidden">
                          {row.label} {d}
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

      {mode === "edit" && (!agendaClicks || dirty) ? (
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
