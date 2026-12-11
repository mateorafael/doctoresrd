/**
 * Patient's record access log.
 */
import { useCallback } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { MyAccessLog } from "../components/AccessLog";
import { clearAccountSession, getAccountToken } from "../auth/accountSession";
import { useI18n } from "../i18n/context";

/** /paciente/accesos — "Quién vio mi historial". */
export function PatientAccessLogPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const token = getAccountToken("patient");
  const onAuthError = useCallback(() => {
    clearAccountSession();
    navigate("/login?tipo=paciente", { replace: true });
  }, [navigate]);
  if (!token) return <Navigate to="/login?tipo=paciente" replace />;
  return (
    <div className="page emr-page">
      <div className="page-head">
        <h1>{t("myAccessLogTitle")}</h1>
        <Link className="btn btn-secondary" to="/paciente">
          {t("myProfile")}
        </Link>
      </div>
      <p className="muted small">{t("myAccessLogHelp")}</p>
      <MyAccessLog token={token} onAuthError={onAuthError} />
    </div>
  );
}
