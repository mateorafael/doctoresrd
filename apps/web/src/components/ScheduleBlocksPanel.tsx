/**
 * Doctor's time-off blocks.
 */
import { useState, type FormEvent } from "react";
import { formatCedulaTyping } from "../utils/cedulaInput";
import { api, ApiError } from "../api/client";
import { useI18n } from "../i18n/context";
import type {
  Booking,
  CreateScheduleBlockResult,
  PracticeLocation,
  ScheduleBlock,
  ScheduleBlockRequest,
} from "../types";
import { fillTemplate } from "../utils/bookingCancel";
import { formatDateTime, formatTime } from "../utils/formatTime";
import { drTodayKey } from "../utils/drTime";
import {
  blockTimeOptions,
  formatBlockSummary,
  toBlockRequest,
  validateBlockForm,
  type BlockFormState,
} from "../utils/scheduleBlocks";
import { StatusMessage } from "./StatusMessage";

/** Today (YYYY-MM-DD) in the Dominican Republic. */
function todayInDr(): string {
  return drTodayKey();
}

const TIME_OPTIONS = blockTimeOptions();

type Props = {
  token: string;
  locations: PracticeLocation[];
  blocks: ScheduleBlock[] | null;
  loading: boolean;
  error: string | null;
  onReload: () => void;
  /** Called after a block was created / removed; bookingsChanged when any were cancelled. */
  onChanged: (opts: { bookingsChanged: boolean }) => void;
};

type Msg = { kind: "success" | "error"; lines: string[] };

/** Panel component. */
export function ScheduleBlocksPanel({
  token,
  locations,
  blocks,
  loading,
  error,
  onReload,
  onChanged,
}: Props) {
  const { t, lang } = useI18n();
  const [form, setForm] = useState<BlockFormState>(() => {
    const today = todayInDr();
    return {
      startDate: today,
      endDate: today,
      allDay: true,
      startTime: "09:00",
      endTime: "12:00",
      locationId: "",
      note: "",
    };
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg | null>(null);
  /** Request waiting for the doctor's keep / cancel decision. */
  const [pending, setPending] = useState<ScheduleBlockRequest | null>(null);
  const [conflicts, setConflicts] = useState<Booking[]>([]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [cancelReason, setCancelReason] = useState("");
  const [removingId, setRemovingId] = useState<string | null>(null);

  const locName = (id?: string | null) =>
    id ? locations.find((l) => l.id === id)?.name ?? id : t("blockAllLocations");

  function update<K extends keyof BlockFormState>(key: K, value: BlockFormState[K]) {
    setForm((f) => {
      const next = { ...f, [key]: value };
      // Keep the end date on/after the start date.
      if (key === "startDate" && (!f.endDate || f.endDate < String(value))) {
        next.endDate = String(value);
      }
      return next;
    });
    setMsg(null);
  }

  function resetConflicts() {
    setPending(null);
    setConflicts([]);
    setSelected(new Set());
    setCancelReason("");
  }

  function errorText(e: unknown): string {
    return e instanceof ApiError ? e.message : t("errorGeneric");
  }

  async function showConflicts(req: ScheduleBlockRequest): Promise<boolean> {
    const preview = await api.previewBlock(req, token);
    if (preview.conflicts.length === 0) return false;
    setPending(req);
    setConflicts(preview.conflicts);
    setSelected(new Set());
    return true;
  }

  function resultMessage(res: CreateScheduleBlockResult): Msg {
    if (res.cancelled.length === 0 && res.kept.length === 0 && res.cancelFailed.length === 0) {
      return { kind: "success", lines: [t("blockCreated")] };
    }
    const lines = [
      fillTemplate(t("blockResultSummary"), {
        cancelled: String(res.cancelled.length),
        kept: String(res.kept.length),
      }),
    ];
    const emailed = res.cancelled.filter((c) => c.emailSent);
    const notEmailed = res.cancelled.filter((c) => !c.emailSent);
    if (emailed.length) {
      lines.push(
        fillTemplate(t("blockEmailSentTo"), {
          emails: emailed.map((c) => c.booking.email).join(", "),
        })
      );
    }
    if (notEmailed.length) {
      lines.push(
        fillTemplate(t("blockEmailNotSent"), {
          phones: notEmailed.map((c) => `${c.booking.patientName} (${c.booking.phone})`).join(", "),
        })
      );
    }
    if (res.cancelFailed.length) {
      lines.push(
        fillTemplate(t("blockCancelFailed"), {
          errors: res.cancelFailed.map((f) => f.error).join("; "),
        })
      );
    }
    return {
      kind: notEmailed.length || res.cancelFailed.length ? "error" : "success",
      lines,
    };
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const err = validateBlockForm(form);
    if (err) {
      setMsg({ kind: "error", lines: [t(err)] });
      return;
    }
    const req = toBlockRequest(form);
    setBusy(true);
    setMsg(null);
    try {
      if (await showConflicts(req)) return;
      const res = await api.createBlock(req, token);
      setMsg(resultMessage(res));
      setForm((f) => ({ ...f, note: "" }));
      onChanged({ bookingsChanged: false });
    } catch (e2) {
      setMsg({ kind: "error", lines: [errorText(e2)] });
    } finally {
      setBusy(false);
    }
  }

  async function confirmBlock(cancelIds: string[]) {
    if (!pending) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.createBlock(
        {
          ...pending,
          acknowledgeConflicts: true,
          cancelBookingIds: cancelIds,
          ...(cancelIds.length && cancelReason.trim()
            ? { cancellationReason: cancelReason.trim() }
            : {}),
        },
        token
      );
      setMsg(resultMessage(res));
      resetConflicts();
      setForm((f) => ({ ...f, note: "" }));
      onChanged({ bookingsChanged: res.cancelled.length > 0 });
    } catch (e) {
      setMsg({ kind: "error", lines: [errorText(e)] });
    } finally {
      setBusy(false);
    }
  }

  async function onRemove(block: ScheduleBlock) {
    if (!window.confirm(t("blockConfirmRemove"))) return;
    setRemovingId(block.id);
    setMsg(null);
    try {
      await api.deleteBlock(block.id, token);
      setMsg({ kind: "success", lines: [t("blockRemoved")] });
      onChanged({ bookingsChanged: false });
    } catch (e) {
      setMsg({ kind: "error", lines: [errorText(e)] });
    } finally {
      setRemovingId(null);
    }
  }

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const deciding = pending !== null;

  return (
    <div className="block-panel" id="doctor-blocks">
      <h3>{t("blockTitle")}</h3>
      <p className="muted small">{t("blockHint")}</p>

      <form onSubmit={(e) => void onSubmit(e)}>
        <fieldset disabled={busy || deciding} style={{ border: "none", padding: 0, margin: 0 }}>
          <div className="block-form-grid">
            <label>
              {t("blockFromDate")}
              <input
                type="date"
                required
                value={form.startDate}
                min={todayInDr()}
                onChange={(e) => update("startDate", e.target.value)}
              />
            </label>
            <label>
              {t("blockToDate")}
              <input
                type="date"
                required
                value={form.endDate}
                min={form.startDate || todayInDr()}
                onChange={(e) => update("endDate", e.target.value)}
              />
            </label>
            <label className="block-allday">
              <input
                type="checkbox"
                checked={form.allDay}
                onChange={(e) => update("allDay", e.target.checked)}
              />
              {t("blockAllDay")}
            </label>
            {!form.allDay && (
              <>
                <label>
                  {t("blockStartTime")}
                  <select
                    value={form.startTime}
                    onChange={(e) => update("startTime", e.target.value)}
                  >
                    {TIME_OPTIONS.slice(0, -1).map((v) => (
                      <option key={v} value={v}>
                        {formatTime(v, lang)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("blockEndTime")}
                  <select
                    value={form.endTime}
                    onChange={(e) => update("endTime", e.target.value)}
                  >
                    {TIME_OPTIONS.slice(1).map((v) => (
                      <option key={v} value={v}>
                        {formatTime(v, lang)}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {locations.length > 1 && (
              <label>
                {t("blockLocation")}
                <select
                  value={form.locationId}
                  onChange={(e) => update("locationId", e.target.value)}
                >
                  <option value="">{t("blockAllLocations")}</option>
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              {t("blockNote")}
              <input
                type="text"
                maxLength={200}
                value={form.note}
                placeholder={t("blockNotePlaceholder")}
                onChange={(e) => update("note", e.target.value)}
              />
            </label>
          </div>
          <p className="muted small">{t("blockNoteHint")}</p>
          {!deciding && (
            <div className="block-form-actions">
              <button type="submit" className="btn btn-primary">
                {busy ? t("blockSubmitting") : t("blockSubmit")}
              </button>
            </div>
          )}
        </fieldset>
      </form>

      {deciding && (
        <div className="cancel-booking-panel block-conflicts" role="group" aria-label={t("blockTitle")}>
          <p>
            <strong>
              {fillTemplate(t("blockConflictsTitle"), { count: String(conflicts.length) })}
            </strong>
          </p>
          <p className="muted small">{t("blockConflictsHint")}</p>
          <div className="block-form-actions" style={{ marginTop: 0 }}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => setSelected(new Set(conflicts.map((b) => b.id)))}
            >
              {t("blockSelectAll")}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => setSelected(new Set())}
            >
              {t("blockSelectNone")}
            </button>
          </div>
          <ul className="block-conflict-list">
            {conflicts.map((b) => (
              <li key={b.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={selected.has(b.id)}
                    disabled={busy}
                    onChange={() => toggle(b.id)}
                  />
                  <span>
                    <strong>{formatDateTime(b.start, lang)}</strong> — {b.patientName}
                    {b.cedula ? <span className="small"> · {formatCedulaTyping(b.cedula)}</span> : null}
                    <br />
                    <span className="muted small">
                      {locName(b.locationId)} · {b.phone} · {b.email}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {selected.size > 0 && (
            <label>
              {t("cancelReasonLabel")}
              <textarea
                value={cancelReason}
                maxLength={1000}
                placeholder={t("blockCancelReasonPlaceholder")}
                onChange={(e) => setCancelReason(e.target.value)}
                disabled={busy}
              />
            </label>
          )}
          <div className="cancel-booking-actions">
            <button
              type="button"
              className="btn btn-danger-solid"
              disabled={busy || selected.size === 0}
              onClick={() => void confirmBlock([...selected])}
            >
              {busy
                ? t("blockSubmitting")
                : fillTemplate(t("blockCancelSelected"), { count: String(selected.size) })}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void confirmBlock([])}
            >
              {t("blockKeepAll")}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={resetConflicts}
            >
              {t("blockBack")}
            </button>
          </div>
        </div>
      )}

      {msg && (
        <StatusMessage kind={msg.kind}>
          {msg.lines.map((line, i) => (
            <span key={i} style={{ display: "block" }}>
              {line}
            </span>
          ))}
        </StatusMessage>
      )}

      <h4 style={{ margin: "1rem 0 0.25rem" }}>{t("blockUpcoming")}</h4>
      {loading && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
      {error && (
        <StatusMessage kind="error" onRetry={onReload} retryLabel={t("retry")}>
          {error}
        </StatusMessage>
      )}
      {!loading && !error && blocks && blocks.length === 0 && (
        <p className="muted small">{t("blockNone")}</p>
      )}
      {blocks && blocks.length > 0 && (
        <ul className="block-list">
          {blocks.map((b) => {
            const { dates, hours } = formatBlockSummary(b, lang, t("blockAllDay"));
            const inside = b.bookingsInside ?? [];
            return (
              <li key={b.id} className="block-list-item">
                <div>
                  <p>
                    <strong>{dates}</strong> · {hours}
                  </p>
                  <p className="muted small">
                    {locName(b.locationId)}
                    {b.note ? ` · ${b.note}` : ""}
                  </p>
                  {inside.length > 0 && (
                    <p className="muted small">
                      {fillTemplate(t("blockKeptBookings"), { count: String(inside.length) })}:{" "}
                      {inside
                        .map((x) => `${formatDateTime(x.start, lang)} (${x.patientName})`)
                        .join(", ")}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={removingId === b.id}
                  onClick={() => void onRemove(b)}
                >
                  {removingId === b.id ? t("loading") : t("blockRemove")}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
