/**
 * Booking form that opens in place on the doctor's profile.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError } from "../api/client";
import { getAccountToken } from "../auth/accountSession";
import { emrApi } from "../api/emr";
import { useI18n } from "../i18n/context";
import type { DictKey } from "../i18n/dict";
import type { Booking, PracticeLocation, Slot } from "../types";
import type { DependentSummary } from "../utils/emr";
import { bookingPrefill } from "../utils/bookingPrefill";
import { BookingConfirmation, BookingWhenLine } from "./BookingSummary";
import { PrivacyConsentNote } from "./PrivacyConsentNote";
import { StatusMessage } from "./StatusMessage";
import { locationOptionLabel } from "../utils/locationLabels";
import { formatCedulaTyping, isCompleteCedula } from "../utils/cedulaInput";

/** Message key for a booking error code. */
function bookingErrorKey(code?: string): DictKey | null {
  return code ? (`err${code}` as DictKey) : null;
}

type InlineBookingFormProps = {
  doctorId: string;
  doctorName: string;
  slot: Slot;
  location?: PracticeLocation;
  onClose: () => void;
  /** Called after "book another" so the grid can refresh. */
  onBookAnother: () => void;
};

/** Booking form shown in place, under the profile's week grid (replaces the old /book page). */
export function InlineBookingForm({ doctorId, doctorName, slot, location, onClose, onBookAnother }: InlineBookingFormProps) {
  const { t } = useI18n();
  const [patientName, setPatientName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [selfName, setSelfName] = useState("");
  const [cedula, setCedula] = useState("");
  const [selfCedula, setSelfCedula] = useState("");
  const [cedulaError, setCedulaError] = useState(false);
  const [dependents, setDependents] = useState<DependentSummary[]>([]);
  const [forWhom, setForWhom] = useState("self");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [booking, setBooking] = useState<Booking | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    el.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
    el.querySelector<HTMLInputElement>("input, select")?.focus({ preventScroll: true });
  }, [slot.id]);

  // Logged-in patient: prefill from the account and offer their dependents.
  useEffect(() => {
    const token = getAccountToken("patient");
    if (!token) return;
    let cancelled = false;
    emrApi.patientMe(token).then((me) => {
      if (cancelled) return;
      const p = bookingPrefill(me);
      setSelfName(p.patientName);
      const own = formatCedulaTyping(me.cedula ?? "");
      setSelfCedula(own);
      setCedula((v) => v || own);
      setPatientName((v) => v || p.patientName);
      setPhone((v) => v || p.phone);
      setEmail((v) => v || p.email);
    }).catch(() => undefined);
    emrApi.myDependents(token).then((d) => { if (!cancelled) setDependents(d); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  // A minor dependent without their own cédula books with the tutor's (the logged-in patient's).
  const dep = dependents.find((d) => d.id === forWhom);
  const guardian = Boolean(dep && !dep.cedula && (dep.age == null || dep.age < 18));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!isCompleteCedula(cedula)) {
      setCedulaError(true);
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      setBooking(await api.createBooking({ doctorId, slotId: slot.id, patientName, phone, email, cedula, cedulaIsGuardian: guardian }, getAccountToken("patient")));
    } catch (err) {
      if (err instanceof ApiError) {
        const key = bookingErrorKey(err.code);
        const localized = key && t(key) !== key ? t(key) : err.message;
        setSubmitError(err.code ? `${err.code}: ${localized}` : localized);
      } else setSubmitError(t("errorGeneric"));
    } finally {
      setSubmitting(false);
    }
  }

  if (booking) {
    return (
      <div className="inline-booking" ref={rootRef} data-testid="inline-booking-success">
        <BookingConfirmation doctorId={doctorId} doctorName={doctorName} booking={booking}
          onBookAnother={() => { setBooking(null); onBookAnother(); }} />
      </div>
    );
  }

  return (
    <div className="inline-booking" ref={rootRef}>
      <div className="inline-booking-head">
        <BookingWhenLine start={slot.start} />
        <button type="button" className="inline-booking-close" onClick={onClose} aria-label={t("bookingClose")}>×</button>
      </div>
      {location ? <p className="muted small">{locationOptionLabel(location)}</p> : null}
      <form className="stack-form booking-form" onSubmit={onSubmit} data-testid="inline-booking-form">
        {dependents.length > 0 ? (
          <label>
            {t("bookFor")}
            <select value={forWhom} onChange={(e) => {
              const v = e.target.value;
              setForWhom(v);
              const d = dependents.find((x) => x.id === v);
              setPatientName(v === "self" ? selfName : d?.name ?? "");
              setCedula(v === "self" || !d?.cedula ? selfCedula : formatCedulaTyping(d.cedula));
              setCedulaError(false);
            }}>
              <option value="self">{t("bookForMe")}</option>
              {dependents.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
        ) : null}
        <label>
          {t("patientName")}
          <input required value={patientName} onChange={(e) => setPatientName(e.target.value)} autoComplete="name" />
        </label>
        <label>
          {guardian ? t("cedulaGuardian") : t("cedulaLabel")}
          <input
            required
            inputMode="numeric"
            autoComplete="off"
            name="cedula"
            placeholder="000-0000000-0"
            maxLength={13}
            pattern="\d{3}-\d{7}-\d"
            value={cedula}
            aria-invalid={cedulaError || undefined}
            onChange={(e) => { setCedula(formatCedulaTyping(e.target.value)); setCedulaError(false); }}
          />
          {cedulaError ? <span className="field-error small" role="alert">{t("cedulaInvalid")}</span> : null}
        </label>
        <label>
          {t("phone")}
          <input required type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" />
        </label>
        <label>
          {t("email")}
          <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
        </label>
        {submitError && <StatusMessage kind="error">{submitError}</StatusMessage>}
        <PrivacyConsentNote />
        <button type="submit" className="btn btn-primary" disabled={submitting}>
          {submitting ? t("loading") : t("confirmBooking")}
        </button>
      </form>
    </div>
  );
}
