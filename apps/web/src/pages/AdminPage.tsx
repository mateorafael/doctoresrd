import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../api/client";
import { StatusMessage } from "../components/StatusMessage";
import { useI18n } from "../i18n/context";
import type { DoctorSummary } from "../types";

const ADMIN_TOKEN_KEY = "doctoresrd_admin_token";

export function AdminPage() {
  const { t, lang } = useI18n();
  const [token, setToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem(ADMIN_TOKEN_KEY);
    } catch {
      return null;
    }
  });
  const [email, setEmail] = useState("admin@doctoresrd.com");
  const [password, setPassword] = useState("admin123");
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginErr, setLoginErr] = useState<string | null>(null);
  const [rows, setRows] = useState<DoctorSummary[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(
    async (tok: string) => {
      setLoading(true);
      setActionErr(null);
      try {
        const list = await api.listVerifications(tok, "pending");
        setRows(list);
      } catch (e) {
        setRows(null);
        setActionErr(e instanceof ApiError ? e.message : t("errorGeneric"));
      } finally {
        setLoading(false);
      }
    },
    [t]
  );

  useEffect(() => {
    if (token) void load(token);
  }, [token, load]);

  async function onLogin(e: FormEvent) {
    e.preventDefault();
    setLoginBusy(true);
    setLoginErr(null);
    try {
      const res = await api.adminLogin(email.trim(), password);
      try {
        localStorage.setItem(ADMIN_TOKEN_KEY, res.token);
      } catch {
        /* ignore */
      }
      setToken(res.token);
    } catch (err) {
      setLoginErr(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setLoginBusy(false);
    }
  }

  function logout() {
    setToken(null);
    setRows(null);
    try {
      localStorage.removeItem(ADMIN_TOKEN_KEY);
    } catch {
      /* ignore */
    }
  }

  async function resolve(doctorId: string, action: "approve" | "reject") {
    if (!token) return;
    setActionErr(null);
    setMsg(null);
    try {
      await api.resolveVerification(token, doctorId, action);
      setMsg(action === "approve" ? t("approve") : t("reject"));
      await load(token);
    } catch (e) {
      setActionErr(e instanceof ApiError ? e.message : t("errorGeneric"));
    }
  }

  if (!token) {
    return (
      <div className="page">
        <h1>{t("adminLogin")}</h1>
        <form className="card stack-form" onSubmit={onLogin}>
          <label>
            {t("email")}
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>
          <label>
            {t("password")}
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          {loginErr && <StatusMessage kind="error">{loginErr}</StatusMessage>}
          <button type="submit" className="btn btn-primary" disabled={loginBusy}>
            {loginBusy ? t("loading") : t("login")}
          </button>
          <p className="muted small">Demo: admin@doctoresrd.com / admin123</p>
        </form>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>{t("adminVerifications")}</h1>
        <button type="button" className="btn btn-secondary" onClick={logout}>
          {t("logout")}
        </button>
      </div>
      {loading && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
      {actionErr && <StatusMessage kind="error">{actionErr}</StatusMessage>}
      {msg && <StatusMessage kind="success">{msg}</StatusMessage>}
      {!loading && rows && rows.length === 0 && (
        <p className="muted">{t("noPendingVerifications")}</p>
      )}
      <ul className="card-list">
        {(rows ?? []).map((d) => (
          <li key={d.id} className="card">
            <strong>{d.name}</strong>
            <p className="muted small">
              {t("exequaturNumber")}: {d.exequaturNumber ?? "—"} ·{" "}
              {t("specialty")}: {d.exequaturSpecialtyId ?? "—"} ·{" "}
              {lang === "es" ? d.specialtyNameEs ?? d.specialtyName : d.specialtyName}
            </p>
            <div className="row-actions" style={{ display: "flex", gap: "0.5rem" }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void resolve(d.id, "approve")}
              >
                {t("approve")}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void resolve(d.id, "reject")}
              >
                {t("reject")}
              </button>
              <Link className="btn btn-secondary" to={`/doctors/${d.id}`}>
                {t("viewPublicProfile")}
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
