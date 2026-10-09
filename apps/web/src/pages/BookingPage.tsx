import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../api/client";
import { getAccountToken } from "../auth/accountSession";
import { ScheduleWeekGrid } from "../components/ScheduleWeekGrid";
import { StatusMessage } from "../components/StatusMessage";
import { PrivacyConsentNote } from "../components/PrivacyConsentNote";
import { ProfileUnavailable, isProfileUnavailableCode } from "../components/ProfileUnavailable";
import { useI18n } from "../i18n/context";
import type { DictKey } from "../i18n/dict";
import type { Booking, DoctorProfile, Slot, Specialty } from "../types";
import { BookingConfirmation, BookingWhenLine } from "../components/BookingSummary";
import { doctorSpecialtyLabel } from "../utils/specialtyLabels";
import { locationOptionLabel } from "../utils/locationLabels";
import { PHONE_QUERY } from "../utils/useMediaQuery";
import { emrApi } from "../api/emr";
import { bookingPrefill } from "../utils/bookingPrefill";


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
  const [unavailable, setUnavailable] = useState(false);

  const [selectedSlotId, setSelectedSlotId] = useState(preSlot);
  const [activeLocId, setActiveLocId] = useState("");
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

  // Logged-in patient: prefill name / phone / email from their account (QA I-11), never over typed text.
  useEffect(() => {
    const token = getAccountToken("patient");
    if (!token) return;
    let cancelled = false;
    emrApi
      .patientMe(token)
      .then((me) => {
        if (cancelled) return;
        const p = bookingPrefill(me);
        setPatientName((v) => v || p.patientName);
        setPhone((v) => v || p.phone);
        setEmail((v) => v || p.email);
      })
      .catch(() => {
        /* prefill is optional */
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
      setActiveLocId((prev) => prev || doc.locations[0]?.id || "");
    } catch (e) {
      if (e instanceof ApiError && e.status === 404 && isProfileUnavailableCode(e.code)) {
        setUnavailable(true);
      } else {
        setError(e instanceof ApiError ? e.message : t("errorGeneric"));
      }
    } finally {
      setLoading(false);
    }
  }, [id, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = useMemo(
    () => slots.find((s) => s.id === selectedSlotId),
    [slots, selectedSlotId]
  );

  // Phones: the patient form renders below a tall day grid, so jump to it once a slot is picked.
  const formRef = useRef<HTMLFormElement | null>(null);
  useEffect(() => {
    if (!selected || typeof window === "undefined") return;
    if (!window.matchMedia?.(PHONE_QUERY).matches) return;
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [selected]);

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
      }, getAccountToken("patient"));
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

  if (unavailable) {
    return <ProfileUnavailable t={t} />;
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
        <BookingConfirmation
          doctorId={doctor.id}
          doctorName={doctor.name}
          booking={booking}
          onBookAnother={() => {
            setBooking(null);
            setSelectedSlotId("");
            void load();
          }}
        />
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
        {doctor.locations.length > 1 ? (
          <label className="loc-select">
            {t("chooseLocation")}
            <select
              value={activeLocId}
              onChange={(e) => {
                setActiveLocId(e.target.value);
                setSelectedSlotId("");
              }}
            >
              {doctor.locations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {locationOptionLabel(loc)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <ScheduleWeekGrid
          mode="book"
          doctorId={doctor.id}
          locations={doctor.locations}
          locationId={activeLocId || doctor.locations[0]?.id}
          onLocationIdChange={(id) => {
            setActiveLocId(id);
            setSelectedSlotId("");
          }}
          hideLocationSelect
          selectedSlotId={selectedSlotId}
          onSelectSlot={(slot) => {
            setSelectedSlotId(slot.id);
            setSlots((prev) =>
              prev.some((s) => s.id === slot.id) ? prev : [...prev, slot]
            );
          }}
        />
      </section>

      {selected && (
        <form className="card stack-form booking-form" onSubmit={onSubmit} ref={formRef}>
          <BookingWhenLine start={selected.start} />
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
          <PrivacyConsentNote />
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
