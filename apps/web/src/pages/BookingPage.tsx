import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../api/client";
import { StatusMessage } from "../components/StatusMessage";
import { useI18n } from "../i18n/context";
import type { DictKey } from "../i18n/dict";
import type { Booking, DoctorProfile, Slot, Specialty } from "../types";
import { doctorSpecialtyLabel } from "../utils/specialtyLabels";

function isSlotOpen(s: Slot): boolean {
  if (s.status) return s.status === "open";
  return s.available !== false;
}

function bookingErrorKey(code?: string): DictKey | null {
  if (!code) return null;
  const key = `err${code}` as DictKey;
  return key;
}

export function BookingPage() {
  const { id = "" } = useParams();
  const [searchParams] = useSearchParams();
  const preSlot = searchParams.get("slot") ?? "";
  const { t, lang } = useI18n();
  const [specialties, setSpecialties] = useState<Specialty[]>([]);

  const [doctor, setDoctor] = useState<DoctorProfile | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedSlotId, setSelectedSlotId] = useState(preSlot);
  const [patientName, setPatientName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [booking, setBooking] = useState<Booking | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getSpecialties()
      .then((specs) => {
        if (!cancelled) setSpecialties(specs);
      })
      .catch(() => {
        /* catalog fallback optional */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const [doc, slotList] = await Promise.all([
        api.getDoctor(id),
        api.getSlots(id),
      ]);
      setDoctor(doc);
      setSlots(slotList);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t("errorGeneric"));
    } finally {
      setLoading(false);
    }
  }, [id, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const openSlots = useMemo(
    () =>
      slots
        .filter(isSlotOpen)
        .slice()
        .sort((a, b) => a.start.localeCompare(b.start)),
    [slots]
  );

  const selected = openSlots.find((s) => s.id === selectedSlotId);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!id || !selectedSlotId) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const result = await api.createBooking({
        doctorId: id,
        slotId: selectedSlotId,
        patientName,
        phone,
        email,
      });
      setBooking(result);
    } catch (err) {
      if (err instanceof ApiError) {
        const key = bookingErrorKey(err.code);
        const localized =
          key && t(key) !== key ? t(key) : err.message;
        setSubmitError(
          err.code ? `${err.code}: ${localized}` : localized
        );
      } else {
        setSubmitError(t("errorGeneric"));
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="page">
        <StatusMessage kind="loading">{t("loading")}</StatusMessage>
      </div>
    );
  }

  if (error || !doctor) {
    return (
      <div className="page">
        <StatusMessage kind="error" onRetry={() => void load()} retryLabel={t("retry")}>
          {error ?? t("errorGeneric")}
        </StatusMessage>
      </div>
    );
  }

  if (booking) {
    return (
      <div className="page">
        <div className="card success-card">
          <StatusMessage kind="success">{t("bookingSuccess")}</StatusMessage>
          <p>
            <strong>{doctor.name}</strong>
          </p>
          <p>
            {t("bookingId")}: <code>{booking.id}</code>
          </p>
          <p>
            {t("when")}:{" "}
            {new Date(booking.start).toLocaleString()} –{" "}
            {new Date(booking.end).toLocaleTimeString()}
          </p>
          <p>
            {t("patient")}: {booking.patientName}
          </p>
          <div className="filter-actions">
            <Link to={`/doctors/${doctor.id}`} className="btn btn-secondary">
              {t("profile")}
            </Link>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setBooking(null);
                setSelectedSlotId("");
                void load();
              }}
            >
              {t("bookAnother")}
            </button>
            <Link
              to={`/doctors/${doctor.id}`}
              className="btn btn-secondary"
            >
              {t("leaveReview")}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <p>
        <Link to={`/doctors/${doctor.id}`}>{t("back")}</Link>
      </p>
      <h1>{t("bookingTitle")}</h1>
      <p className="muted">
        {doctor.name} · {doctorSpecialtyLabel(doctor, lang, specialties)}
      </p>

      <section className="card">
        <h2>{t("pickSlot")}</h2>
        {openSlots.length === 0 ? (
          <StatusMessage kind="empty">{t("noSlots")}</StatusMessage>
        ) : (
          <ul className="slot-grid" role="listbox" aria-label={t("pickSlot")}>
            {openSlots.map((s) => {
              const loc = doctor.locations.find((l) => l.id === s.locationId);
              const selectedCls = s.id === selectedSlotId ? "selected" : "";
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={s.id === selectedSlotId}
                    className={`slot-btn ${selectedCls}`}
                    onClick={() => setSelectedSlotId(s.id)}
                  >
                    <span>{new Date(s.start).toLocaleDateString()}</span>
                    <strong>
                      {new Date(s.start).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </strong>
                    {loc && <span className="muted small">{loc.name}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {selected && (
        <form className="card stack-form" onSubmit={onSubmit}>
          <p className="muted">
            {t("when")}: {new Date(selected.start).toLocaleString()}
          </p>
          <label>
            {t("patientName")}
            <input
              required
              value={patientName}
              onChange={(e) => setPatientName(e.target.value)}
              autoComplete="name"
            />
          </label>
          <label>
            {t("phone")}
            <input
              required
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              autoComplete="tel"
            />
          </label>
          <label>
            {t("email")}
            <input
              required
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
            />
          </label>
          {submitError && (
            <StatusMessage kind="error">{submitError}</StatusMessage>
          )}
          <button
            type="submit"
            className="btn btn-primary"
            disabled={submitting}
          >
            {submitting ? t("loading") : t("confirmBooking")}
          </button>
        </form>
      )}
    </div>
  );
}
