import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../api/client";
import { StatusMessage } from "../components/StatusMessage";
import { useI18n } from "../i18n/context";
import { formatDateTime } from "../utils/formatTime";
import type {
  BillingStatus,
  Booking,
  DoctorSummary,
  SlotGenerateResult,
} from "../types";

const TOKEN_KEY = "doctoresrd-doctor-token";
const DOCTOR_KEY = "doctoresrd-doctor";

function loadStored(): { token: string; doctor: DoctorSummary } | null {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const raw = localStorage.getItem(DOCTOR_KEY);
    if (!token || !raw) return null;
    return { token, doctor: JSON.parse(raw) as DoctorSummary };
  } catch {
    return null;
  }
}

export function DoctorAreaPage() {
  const { t, lang } = useI18n();
  const stored = loadStored();
  const [token, setToken] = useState<string | null>(stored?.token ?? null);
  const [doctor, setDoctor] = useState<DoctorSummary | null>(
    stored?.doctor ?? null
  );

  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("maria.fernandez@example.com");
  const [password, setPassword] = useState("password123");
  const [regName, setRegName] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [name, setName] = useState(doctor?.name ?? "");
  const [city, setCity] = useState(doctor?.city ?? "");
  const [websiteUrl, setWebsiteUrl] = useState(doctor?.websiteUrl ?? "");
  const [publicationsUrl, setPublicationsUrl] = useState(doctor?.publicationsUrl ?? "");
  const [instagramUrl, setInstagramUrl] = useState(doctor?.instagramUrl ?? "");
  const [profileMsg, setProfileMsg] = useState<string | null>(null);
  const [profileErr, setProfileErr] = useState<string | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);

  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [bookingsLoading, setBookingsLoading] = useState(false);
  const [bookingsError, setBookingsError] = useState<string | null>(null);

  const [genResult, setGenResult] = useState<SlotGenerateResult | null>(null);
  const [genBusy, setGenBusy] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);

  const [billing, setBilling] = useState<BillingStatus | null>(null);
  const [billingBusy, setBillingBusy] = useState(false);
  const [billingMsg, setBillingMsg] = useState<string | null>(null);
  const [billingErr, setBillingErr] = useState<string | null>(null);

  const persist = (tok: string, doc: DoctorSummary) => {
    setToken(tok);
    setDoctor(doc);
    setName(doc.name);
    setCity(doc.city);
    setWebsiteUrl(doc.websiteUrl ?? "");
    setPublicationsUrl(doc.publicationsUrl ?? "");
    setInstagramUrl(doc.instagramUrl ?? "");
    try {
      localStorage.setItem(TOKEN_KEY, tok);
      localStorage.setItem(DOCTOR_KEY, JSON.stringify(doc));
    } catch {
      /* ignore */
    }
  };

  const logout = () => {
    setToken(null);
    setDoctor(null);
    setBookings(null);
    setGenResult(null);
    setBilling(null);
    setBillingMsg(null);
    try {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(DOCTOR_KEY);
    } catch {
      /* ignore */
    }
  };

  const loadBookings = useCallback(
    async (tok: string) => {
      setBookingsLoading(true);
      setBookingsError(null);
      try {
        const list = await api.getMyBookings(tok);
        setBookings(list);
      } catch (e) {
        setBookingsError(e instanceof ApiError ? e.message : t("errorGeneric"));
      } finally {
        setBookingsLoading(false);
      }
    },
    [t]
  );

  const loadBilling = useCallback(
    async (tok: string) => {
      try {
        const status = await api.getBillingStatus(tok);
        setBilling(status);
        setDoctor((prev) =>
          prev
            ? {
                ...prev,
                subscriptionStatus:
                  status.subscriptionStatus as DoctorSummary["subscriptionStatus"],
                isBoosted: status.isBoosted,
              }
            : prev
        );
      } catch {
        /* optional */
      }
    },
    []
  );

  useEffect(() => {
    if (token) {
      void loadBookings(token);
      void loadBilling(token);
    }
  }, [token, loadBookings, loadBilling]);

  async function onLogin(e: FormEvent) {
    e.preventDefault();
    setLoginBusy(true);
    setLoginError(null);
    try {
      const res = await api.doctorLogin(email, password);
      if (!res.doctor) {
        setLoginError(t("errorGeneric"));
        return;
      }
      persist(res.token, res.doctor);
    } catch (err) {
      setLoginError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setLoginBusy(false);
    }
  }

  async function onRegister(e: FormEvent) {
    e.preventDefault();
    setLoginBusy(true);
    setLoginError(null);
    try {
      const res = await api.doctorRegister(email, password, regName);
      if (!res.doctor) {
        setLoginError(t("errorGeneric"));
        return;
      }
      persist(res.token, res.doctor);
    } catch (err) {
      setLoginError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setLoginBusy(false);
    }
  }

  async function onSaveProfile(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setProfileBusy(true);
    setProfileErr(null);
    setProfileMsg(null);
    try {
      const updated = await api.updateMyProfile(
        { name, city, websiteUrl, publicationsUrl, instagramUrl },
        token
      );
      setDoctor(updated);
      try {
        localStorage.setItem(DOCTOR_KEY, JSON.stringify(updated));
      } catch {
        /* ignore */
      }
      setProfileMsg(t("profileSaved"));
    } catch (err) {
      setProfileErr(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setProfileBusy(false);
    }
  }

  async function onGenerateSlots() {
    if (!token) return;
    setGenBusy(true);
    setGenError(null);
    setGenResult(null);
    try {
      const result = await api.generateSlots(token, { days: 14 });
      setGenResult(result);
    } catch (err) {
      setGenError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setGenBusy(false);
    }
  }

  async function runBilling(
    action: "subscribe" | "boost"
  ) {
    if (!token) return;
    setBillingBusy(true);
    setBillingErr(null);
    setBillingMsg(null);
    try {
      const result =
        action === "subscribe"
          ? await api.subscribe(token)
          : await api.buyBoost(token);
      if (result.mode === "stripe") {
        setBillingMsg(t("billingStripeRedirect"));
        window.location.href = result.checkoutUrl;
        return;
      }
      setBilling(result.status);
      setDoctor((prev) =>
        prev
          ? {
              ...prev,
              subscriptionStatus: result.status
                .subscriptionStatus as DoctorSummary["subscriptionStatus"],
              isBoosted: result.status.isBoosted,
            }
          : prev
      );
      setBillingMsg(result.message || t("billingFakeOk"));
    } catch (err) {
      setBillingErr(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setBillingBusy(false);
    }
  }

  if (!token || !doctor) {
    return (
      <div className="page">
        <h1>{mode === "login" ? t("doctorLogin") : t("registerTitle")}</h1>
        <form
          className="card stack-form narrow"
          onSubmit={mode === "login" ? onLogin : onRegister}
        >
          {mode === "register" && (
            <label>
              {t("fullName")}
              <input
                required
                value={regName}
                onChange={(e) => setRegName(e.target.value)}
                autoComplete="name"
              />
            </label>
          )}
          <label>
            {t("email")}
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="username"
            />
          </label>
          <label>
            {t("password")}
            <input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={
                mode === "login" ? "current-password" : "new-password"
              }
            />
          </label>
          {loginError && (
            <StatusMessage kind="error">{loginError}</StatusMessage>
          )}
          <button type="submit" className="btn btn-primary" disabled={loginBusy}>
            {loginBusy
              ? t("loading")
              : mode === "login"
                ? t("login")
                : t("register")}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setMode(mode === "login" ? "register" : "login");
              setLoginError(null);
            }}
          >
            {mode === "login" ? t("needAccount") : t("haveAccount")}
          </button>
          <p className="muted small">{t("demoHint")}</p>
        </form>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>{t("doctorPortal")}</h1>
        <button type="button" className="btn btn-secondary" onClick={logout}>
          {t("logout")}
        </button>
      </div>
      <p className="muted">
        {doctor.name} · {doctor.email ?? email}
      </p>

      <section className="card">
        <h2>{t("billing")}</h2>
        <p className="muted small">
          {t("subscription")}:{" "}
          <strong>
            {billing?.subscriptionStatus ?? doctor.subscriptionStatus}
          </strong>
          {" · "}
          {t("boostStatus")}:{" "}
          <strong>
            {(billing?.isBoosted ?? doctor.isBoosted) ? t("yes") : t("no")}
          </strong>
          {billing?.mode ? ` · mode=${billing.mode}` : ""}
        </p>
        <div className="row-actions" style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={billingBusy}
            onClick={() => void runBilling("subscribe")}
          >
            {billingBusy ? t("loading") : t("subscribe")}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={billingBusy}
            onClick={() => void runBilling("boost")}
          >
            {billingBusy ? t("loading") : t("buyBoost")}
          </button>
        </div>
        {billingErr && <StatusMessage kind="error">{billingErr}</StatusMessage>}
        {billingMsg && (
          <StatusMessage kind="success">{billingMsg}</StatusMessage>
        )}
      </section>

      <section className="card">
        <h2>{t("myProfile")}</h2>
        <form className="stack-form" onSubmit={onSaveProfile}>
          <label>
            {t("patientName")}
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            {t("city")}
            <input value={city} onChange={(e) => setCity(e.target.value)} />
          </label>
          <label>
            {t("labelWebsite")}
            <input
              type="url"
              inputMode="url"
              placeholder="https://"
              value={websiteUrl}
              onChange={(e) => setWebsiteUrl(e.target.value)}
            />
          </label>
          <label>
            {t("labelPublications")}
            <input
              type="url"
              inputMode="url"
              placeholder="https://"
              value={publicationsUrl}
              onChange={(e) => setPublicationsUrl(e.target.value)}
            />
          </label>
          <label>
            {t("labelInstagram")}
            <input
              type="url"
              inputMode="url"
              placeholder="https://instagram.com/..."
              value={instagramUrl}
              onChange={(e) => setInstagramUrl(e.target.value)}
            />
          </label>
          {profileErr && (
            <StatusMessage kind="error">{profileErr}</StatusMessage>
          )}
          {profileMsg && (
            <StatusMessage kind="success">{profileMsg}</StatusMessage>
          )}
          <button
            type="submit"
            className="btn btn-primary"
            disabled={profileBusy}
          >
            {profileBusy ? t("loading") : t("saveProfile")}
          </button>
        </form>
      </section>

      <section className="card">
        <h2>{t("generateSlots")}</h2>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void onGenerateSlots()}
          disabled={genBusy}
        >
          {genBusy ? t("loading") : t("generateSlots")}
        </button>
        {genError && <StatusMessage kind="error">{genError}</StatusMessage>}
        {genResult && (
          <StatusMessage kind="success">
            {t("slotsGenerated")}: {genResult.created} {t("created")},{" "}
            {genResult.openCount} {t("openSlots")}, {genResult.skippedOverlapping}{" "}
            {t("skipped")}
          </StatusMessage>
        )}
      </section>

      <section className="card">
        <div className="page-head">
          <h2>{t("myBookings")}</h2>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => token && void loadBookings(token)}
          >
            {t("retry")}
          </button>
        </div>
        {bookingsLoading && (
          <StatusMessage kind="loading">{t("loading")}</StatusMessage>
        )}
        {bookingsError && (
          <StatusMessage
            kind="error"
            onRetry={() => token && void loadBookings(token)}
            retryLabel={t("retry")}
          >
            {bookingsError}
          </StatusMessage>
        )}
        {!bookingsLoading && !bookingsError && bookings && bookings.length === 0 && (
          <StatusMessage kind="empty">{t("noResults")}</StatusMessage>
        )}
        {!bookingsLoading && bookings && bookings.length > 0 && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("when")}</th>
                  <th>{t("patient")}</th>
                  <th>{t("status")}</th>
                </tr>
              </thead>
              <tbody>
                {bookings.map((b) => (
                  <tr key={b.id}>
                    <td>{formatDateTime(b.start, lang)}</td>
                    <td>
                      {b.patientName}
                      <br />
                      <span className="muted small">{b.phone}</span>
                    </td>
                    <td>{b.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
