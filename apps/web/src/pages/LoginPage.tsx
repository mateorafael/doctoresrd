/**
 * Login and signup for every role.
 */
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client";
import { emrApi, termsConsent } from "../api/emr";
import { PatientIcon } from "../components/PatientIcon";
import { TermsCheckbox } from "../components/TermsCheckbox";
import { ClaimProfileForm } from "../components/ClaimProfileForm";
import { ForgotPasswordForm } from "../components/ForgotPasswordForm";
import { StatusMessage } from "../components/StatusMessage";
import { profilePathFor, setAccountSession, type AccountRole } from "../auth/accountSession";
import { useI18n } from "../i18n/context";
import { FREE_MODE } from "../utils/freeMode";
import type { DictKey } from "../i18n/dict";
import { normalizeCedula, normalizeRnc, type AccountAuthResponse } from "../utils/emr";
import { Icon } from "../components/Icon";
import { auxiliaresEnabled } from "../auxiliares/flag";
import { institucionesEnabled } from "../instituciones/flag";
import { InstLoginPage } from "../instituciones/InstLoginPage";
import { StaffLoginForm } from "../auxiliares/StaffLoginForm";

/** ?tipo= value for Profesionales Auxiliares (staff auth backend, not an AccountRole). */
const AUX_TIPO = "auxiliares";
/** ?tipo= value for Clínicas y Hospitales (institution auth backend). */
const INST_TIPO = "instituciones";

/** URL ?tipo= values (Spanish, shareable) ↔ account roles. */
const TIPO_TO_ROLE: Record<string, AccountRole> = { paciente: "patient", farmacia: "pharmacy", laboratorio: "laboratory" };

const TITLES: Record<AccountRole, { login: DictKey; register: DictKey }> = {
  patient: { login: "patientLoginTitle", register: "patientRegisterTitle" },
  pharmacy: { login: "pharmacyLoginTitle", register: "pharmacyRegisterTitle" },
  laboratory: { login: "labLoginTitle", register: "labRegisterTitle" },
};

/**
 * /login — account type picker (Paciente · Doctor · Farmacia · Laboratorio) and
 * the login / sign-up form for patients, pharmacies and labs. "Doctor" goes to
 * the existing doctor portal (/doctor), which also hosts the hidden admin login.
 */
/** `?volver=/doctores/..`: only same-site paths (no protocol-relative or absolute URLs). */
export function safeReturnPath(v: string | null): string | null {
  if (!v || v.length > 200 || !/^\/(?!\/)[A-Za-z0-9/_\-.%?=&#]*$/.test(v)) return null;
  return v;
}

/** Login page with role picker. */
export function LoginPage() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const tipo = params.get("tipo") ?? "";
  const role = TIPO_TO_ROLE[tipo] ?? null;
  const aux = auxiliaresEnabled() && tipo === AUX_TIPO;
  const resetToken = params.get("resetToken");

  const pick = (tipo: string | null) => {
    const next = new URLSearchParams();
    if (tipo) next.set("tipo", tipo);
    const back = safeReturnPath(params.get("volver"));
    if (back) next.set("volver", back);
    setParams(next);
  };

  if (institucionesEnabled() && tipo === INST_TIPO) return <InstLoginPage onBack={() => pick(null)} />;
  if (aux) return <StaffLoginForm onBack={() => pick(null)} />;

  if (!role) {
    return (
      <div className="page login-page role-picker">
        <h1>{t("loginPageTitle")}</h1>
        <p className="muted">{t("loginPageSub")}</p>
        <div className="role-cards">
          <button type="button" className="card role-card role-card--patient" onClick={() => pick("paciente")}>
            <span className="role-card__icon" aria-hidden><PatientIcon size={40} /></span>
            <strong>{t("roleCardPatient")}</strong>
            <span className="muted small">{t("roleCardPatientDesc")}</span>
          </button>
          <Link to="/doctor" className="card role-card role-card--doctor">
            <span className="role-card__icon" aria-hidden><Icon name="stethoscope" size={26} /></span>
            <strong>{t("roleCardDoctor")}</strong>
            <span className="muted small">{t("roleCardDoctorDesc")}</span>
          </Link>
          <button type="button" className="card role-card role-card--pharmacy" onClick={() => pick("farmacia")}>
            <span className="role-card__icon" aria-hidden><Icon name="pill" size={26} /></span>
            <strong>{t("roleCardPharmacy")}</strong>
            <span className="muted small">{t("roleCardPharmacyDesc")}</span>
          </button>
          <button type="button" className="card role-card role-card--lab" onClick={() => pick("laboratorio")}>
            <span className="role-card__icon" aria-hidden><Icon name="flask" size={26} /></span>
            <strong>{t("roleCardLab")}</strong>
            <span className="muted small">{t("roleCardLabDesc")}</span>
          </button>
          {auxiliaresEnabled() ? (
            <button type="button" className="card role-card role-card--auxiliares" onClick={() => pick(AUX_TIPO)}>
              <span className="role-card__icon" aria-hidden><Icon name="stethoscope" size={26} /></span>
              <strong>{t("roleCardAux")}</strong>
              <span className="muted small">{t("roleCardAuxDesc")}</span>
            </button>
          ) : null}
          {institucionesEnabled() ? (
            <button type="button" className="card role-card role-card--instituciones" onClick={() => pick(INST_TIPO)}>
              <span className="role-card__icon" aria-hidden><Icon name="hospital" size={26} /></span>
              <strong>{t("roleCardInst")}</strong>
              <span className="muted small">{t("roleCardInstDesc")}</span>
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  return resetToken ? (
    <ResetForm role={role} token={resetToken} onDone={() => pick(params.get("tipo"))} />
  ) : (
    <AccountForm key={role} role={role} titles={TITLES[role]} onBack={() => pick(null)} />
  );
}

/** Patient/pharmacy/laboratory login and signup form. */
function AccountForm({ role, titles, onBack }: { role: AccountRole; titles: { login: DictKey; register: DictKey }; onBack: () => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Patients: the cédula already has a profile (sign-up) / lost access (login). */
  const [claim, setClaim] = useState<"signup" | "recovery" | null>(null);
  const [forgot, setForgot] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [f, setF] = useState({
    email: "",
    password: "",
    name: "",
    cedula: "",
    phone: "",
    birthDate: "",
    address: "",
    city: "",
    rnc: "",
    registroMercantil: "",
    licenseNumber: "",
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((prev) => ({ ...prev, [k]: e.target.value }));
  const isPatient = role === "patient";
  const register = mode === "register";

  function done(res: AccountAuthResponse) {
    const name = "patient" in res ? res.patient.name : res.facility.name;
    setAccountSession(res.token, res.role, name);
    const back = res.role === "patient" ? safeReturnPath(new URLSearchParams(window.location.search).get("volver")) : null;
    navigate(back ?? profilePathFor(res.role), { replace: true });
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (register && !acceptTerms) {
      setError(t("termsRequired"));
      return;
    }
    if (register && isPatient && !normalizeCedula(f.cedula)) {
      setError(t("cedulaInvalid"));
      return;
    }
    if (register && !isPatient) {
      if (!normalizeRnc(f.rnc)) {
        setError(t("facilityRncInvalid"));
        return;
      }
      if (!f.licenseNumber.trim()) {
        setError(t("facilityLicenseRequired"));
        return;
      }
    }
    setBusy(true);
    try {
      if (!register) {
        done(isPatient ? await emrApi.patientLogin(f.email, f.password) : await emrApi.facilityLogin(role, f.email, f.password));
      } else if (isPatient) {
        done(
          await emrApi.patientRegister({
            email: f.email,
            password: f.password,
            name: f.name,
            cedula: f.cedula,
            phone: f.phone || undefined,
            birthDate: f.birthDate || undefined,
            ...termsConsent(),
          })
        );
      } else {
        done(
          await emrApi.facilityRegister(role, {
            email: f.email,
            password: f.password,
            name: f.name,
            address: f.address,
            city: f.city || undefined,
            phone: f.phone,
            rnc: f.rnc,
            ...termsConsent(),
            registroMercantil: f.registroMercantil.trim() || undefined,
            licenseNumber: f.licenseNumber.trim(),
          })
        );
      }
    } catch (err) {
      if (register && isPatient && err instanceof ApiError && err.code === "CEDULA_TAKEN") {
        setClaim("signup");
        return;
      }
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setBusy(false);
    }
  }

  if (forgot) {
    return (
      <div className="page login-page">
        <h1>{t(titles.login)}</h1>
        <ForgotPasswordForm accountType={role} initialEmail={f.email} onBack={() => setForgot(false)} />
      </div>
    );
  }

  if (isPatient && claim) {
    return (
      <div className="page login-page">
        <h1>{t(claim === "signup" ? titles.register : "recoverTitle")}</h1>
        <ClaimProfileForm
          mode={claim}
          initialCedula={claim === "signup" ? f.cedula : ""}
          initialEmail={f.email}
          onDone={done}
          onCancel={() => {
            setClaim(null);
            setError(null);
          }}
        />
      </div>
    );
  }

  return (
    <div className="page login-page">
      <h1>{t(register ? titles.register : titles.login)}</h1>
      <button type="button" className="btn btn-secondary btn-small role-back" onClick={onBack}>
        ← {t("roleBack")}
      </button>
      <form className="card stack-form narrow" onSubmit={onSubmit} aria-label={t(register ? titles.register : titles.login)}>
        {register && (
          <label>
            {isPatient ? t("fullName") : t("facilityName")}
            <input required maxLength={120} value={f.name} onChange={set("name")} autoComplete={isPatient ? "name" : "organization"} />
          </label>
        )}
        {register && isPatient && (
          <label>
            {t("cedula")}
            <input
              required
              inputMode="numeric"
              placeholder="001-1234567-8"
              maxLength={13}
              value={f.cedula}
              onChange={set("cedula")}
              aria-describedby="cedula-hint"
            />
            <span id="cedula-hint" className="muted small">{t("cedulaHint")}</span>
          </label>
        )}
        <label>
          {t("email")}
          <input type="email" required value={f.email} onChange={set("email")} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
        </label>
        <label>
          {t("password")}
          <input
            type="password"
            required
            minLength={register ? 10 : undefined}
            maxLength={128}
            value={f.password}
            onChange={set("password")}
            autoComplete={register ? "new-password" : "current-password"}
          />
        </label>
        {register && <p className="muted small">{t("passwordPolicyHint")}</p>}
        {register && isPatient && (
          <>
            <label>
              {t("phoneOptional")}
              <input type="tel" maxLength={25} value={f.phone} onChange={set("phone")} autoComplete="tel" />
            </label>
            <label>
              {t("birthDateOptional")}
              <input type="date" value={f.birthDate} onChange={set("birthDate")} autoComplete="bday" />
            </label>
          </>
        )}
        {register && !isPatient && (
          <>
            <label>
              {t("facilityAddress")}
              <input required maxLength={300} value={f.address} onChange={set("address")} autoComplete="street-address" />
            </label>
            <label>
              {t("facilityCity")}
              <input maxLength={120} value={f.city} onChange={set("city")} />
            </label>
            <label>
              {t("phone")}
              <input type="tel" required maxLength={25} value={f.phone} onChange={set("phone")} autoComplete="tel" />
            </label>
            <label>
              {t("facilityRnc")}
              <input
                required
                inputMode="numeric"
                placeholder="1-01-12345-6"
                maxLength={20}
                value={f.rnc}
                onChange={set("rnc")}
                aria-describedby="rnc-hint"
              />
              <span id="rnc-hint" className="muted small">{t("facilityRncHint")}</span>
            </label>
            <label>
              {t("facilityLicense")}
              <input required maxLength={60} value={f.licenseNumber} onChange={set("licenseNumber")} aria-describedby="hab-hint" />
              <span id="hab-hint" className="muted small">{t("facilityLicenseHint")}</span>
            </label>
            <label>
              {t("facilityRegistroMercantil")}
              <input maxLength={40} value={f.registroMercantil} onChange={set("registroMercantil")} />
            </label>
            <p className="muted small">{t("facilityReviewNote")}</p>
            <p className="muted small">{t(FREE_MODE ? "perLocationNoteFree" : "perLocationNote")}</p>
          </>
        )}
        {register && <TermsCheckbox kind={isPatient ? "patient" : "provider"} checked={acceptTerms} onChange={setAcceptTerms} />}
        {error && <StatusMessage kind="error">{error}</StatusMessage>}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? t("loading") : register ? t("register") : t("login")}
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            setMode(register ? "login" : "register");
            setError(null);
          }}
        >
          {register ? t("haveAccount") : t("needAccount")}
        </button>
        {!register && (
          <button
            type="button"
            className="link-button small"
            onClick={() => {
              setError(null);
              setForgot(true);
            }}
          >
            {t("forgotLink")}
          </button>
        )}
        {isPatient && !register && (
          <button type="button" className="link-button small" onClick={() => setClaim("recovery")}>
            {t("recoverLink")}
          </button>
        )}
      </form>
    </div>
  );
}

/** Password reset form. */
function ResetForm({ role, token, onDone }: { role: AccountRole; token: string; onDone: () => void }) {
  const { t } = useI18n();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await emrApi.accountPasswordReset(role, token, password);
      setOk(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <h1>{t("resetPasswordFor")}</h1>
      {ok ? (
        <div className="card stack-form narrow">
          <StatusMessage kind="success">{t("resetPasswordDone")}</StatusMessage>
          <button type="button" className="btn btn-primary" onClick={onDone}>
            {t("login")}
          </button>
        </div>
      ) : (
        <form className="card stack-form narrow" onSubmit={onSubmit}>
          <label>
            {t("password")}
            <input type="password" required minLength={10} maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
          </label>
          <p className="muted small">{t("passwordPolicyHint")}</p>
          {error && <StatusMessage kind="error">{error}</StatusMessage>}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? t("loading") : t("resetPasswordSubmit")}
          </button>
        </form>
      )}
    </div>
  );
}
