/**
 * Access-log viewers: the admin audit screen (/admin?tab=auditoria) and the
 * patient's "Quién vio mi historial" (/paciente/accesos). Times in DR time.
 */
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ApiError, api } from "../api/client";
import { emrApi, type AccessLogQuery } from "../api/emr";
import { useI18n } from "../i18n/context";
import { formatDrDateTime } from "../utils/drTime";
import type { AccessLogAction, AccessLogPage, AccessLogView, AccountRole } from "../utils/emr";
import { StatusMessage } from "./StatusMessage";

type Lang = "es" | "en";

/** Labels of access actions. */
export const ACCESS_ACTION_LABELS: Record<AccessLogAction, { es: string; en: string }> = {
  "referral.send": { es: "Refirió al paciente", en: "Referred the patient" },
  "referral.received": { es: "Recibió una referencia (acceso)", en: "Received a referral (access)" },
  "patient.lookup": { es: "Buscó por cédula", en: "Looked up by cédula" },
  "patient.lookup_miss": { es: "Búsqueda sin resultado", en: "Lookup with no match" },
  "record.view": { es: "Vio el historial", en: "Viewed the record" },
  "record.add": { es: "Agregó al historial", en: "Added to the record" },
  "record.print": { es: "Imprimió / descargó", en: "Printed / downloaded" },
  "record.attachment_view": { es: "Abrió un archivo adjunto", en: "Opened an attachment" },
  "patient.bio_update": { es: "Actualizó la ficha médica", en: "Updated the medical summary" },
  "lab_order.fulfill": { es: "Procesó una orden de laboratorio", en: "Processed a lab order" },
  "prescription.fulfill": { es: "Despachó una receta", en: "Dispensed a prescription" },
  "prescription.void": { es: "Anuló una receta despachada", en: "Voided a dispensed prescription" },
  "facility.alert_read": { es: "Leyó una alerta de receta", en: "Read a prescription alert" },
  "patient.tag_add": { es: "Agregó una etiqueta", en: "Added a tag" },
  "patient.tag_remove": { es: "Quitó una etiqueta", en: "Removed a tag" },
  "patient.insurance_update": { es: "Actualizó el seguro médico", en: "Updated health insurance" },
  "patient.create": { es: "Creó el perfil", en: "Created the profile" },
  "patient.recovery_code": { es: "Generó un código de recuperación", en: "Generated a recovery code" },
  "patient.claim": { es: "Reclamó el perfil", en: "Claimed the profile" },
  "patient.recover": { es: "Recuperó el acceso", en: "Recovered access" },
  "facility.verify": { es: "Verificó un establecimiento", en: "Verified a facility" },
  "facility.reject": { es: "Rechazó un establecimiento", en: "Rejected a facility" },
  "doctor.verify": { es: "Verificó un exequátur", en: "Verified an exequátur" },
  "doctor.reject": { es: "Rechazó un exequátur", en: "Rejected an exequátur" },
  "admin.audit_view": { es: "Consultó el registro de accesos", en: "Viewed the access log" },
  "dependent.update": { es: "Editó un dependiente", en: "Edited a dependent" },
  "dependent.migrate": { es: "Migró un dependiente a cuenta común", en: "Migrated a dependent to a regular account" },
  "admin.user_view": { es: "Consultó un usuario", en: "Viewed a user" },
  "admin.user_edit": { es: "Editó datos de un usuario", en: "Edited a user's data" },
  "admin.user_reset": { es: "Envió un restablecimiento de contraseña", en: "Sent a password reset" },
  "admin.user_delete": { es: "Eliminó un usuario completamente", en: "Deleted a user completely" },
};

const ACTOR_TYPE_LABELS: Record<AccountRole, { es: string; en: string }> = {
  doctor: { es: "Médico", en: "Doctor" },
  pharmacy: { es: "Farmacia", en: "Pharmacy" },
  laboratory: { es: "Laboratorio", en: "Laboratory" },
  patient: { es: "Paciente", en: "Patient" },
  admin: { es: "Administración", en: "Admin" },
};

/** Label of an action. */
export function actionLabel(a: string, lang: Lang): string {
  return ACCESS_ACTION_LABELS[a as AccessLogAction]?.[lang] ?? a;
}

/** Presentational table (also rendered in tests). */
export function AccessLogTable({ items, showPatient }: { items: AccessLogView[]; showPatient: boolean }) {
  const { t, lang } = useI18n();
  const l = (lang === "en" ? "en" : "es") as Lang;
  return (
    <div className="table-scroll">
      <table className="data-table access-log-table">
        <thead>
          <tr>
            <th scope="col">{t("accessLogWhen")}</th>
            <th scope="col">{t("accessLogWho")}</th>
            <th scope="col">{t("accessLogAction")}</th>
            {showPatient && <th scope="col">{t("accessLogPatient")}</th>}
          </tr>
        </thead>
        <tbody>
          {items.map((r) => (
            <tr key={r.id} data-testid="access-log-row">
              <td data-label={t("accessLogWhen")}>
                {formatDrDateTime(r.createdAt, l, "medium")} <span className="muted small">({t("drTimeShort")})</span>
              </td>
              <td data-label={t("accessLogWho")}>
                <strong>{r.actorName}</strong>
                <div className="muted small">
                  {ACTOR_TYPE_LABELS[r.actorType]?.[l] ?? r.actorType}
                  {r.actorInstitution && r.actorInstitution !== r.actorName ? ` · ${r.actorInstitution}` : ""}
                  {showPatient ? ` · ${r.actorId}` : ""}
                </div>
              </td>
              <td data-label={t("accessLogAction")}>{actionLabel(r.action, l)}
                {r.detail && <div className="muted small" data-testid="access-detail">{r.detail}</div>}
              </td>
              {showPatient && (
                <td data-label={t("accessLogPatient")}>
                  {r.patientName ? (
                    <>
                      {r.patientName}
                      {r.patientCedula && <div className="muted small">{r.patientCedula}</div>}
                    </>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Pagination controls. */
function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const { t } = useI18n();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="admin-filter" role="group" aria-label={t("accessLogPages")}>
      <button type="button" className="btn btn-secondary btn-small" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        ← {t("accessLogPrev")}
      </button>
      <span className="small">{t("accessLogPageOf").replace("{page}", String(page)).replace("{pages}", String(pages)).replace("{total}", String(total))}</span>
      <button type="button" className="btn btn-secondary btn-small" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        {t("accessLogNext")} →
      </button>
    </div>
  );
}

const EMPTY_FILTERS: AccessLogQuery = { cedula: "", actorType: "", actorId: "", action: "", from: "", to: "" };

/** Admin "Auditoría" tab. */
export function AdminAuditPanel({ token, onAuthError }: { token: string; onAuthError: () => void }) {
  const { t, lang } = useI18n();
  const l = (lang === "en" ? "en" : "es") as Lang;
  const [draft, setDraft] = useState<AccessLogQuery>(EMPTY_FILTERS);
  const [query, setQuery] = useState<AccessLogQuery>({ ...EMPTY_FILTERS, page: 1 });
  const [data, setData] = useState<AccessLogPage | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await emrApi.adminAccessLog(token, { ...query, pageSize: 50 }));
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) return onAuthError();
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    }
  }, [token, query, onAuthError, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const set = (k: keyof AccessLogQuery) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [k]: e.target.value }));

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setQuery({ ...draft, page: 1 });
  }

  return (
    <section aria-labelledby="admin-audit-title">
      <h2 id="admin-audit-title" className="section-title">{t("adminAuditTitle")}</h2>
      <p className="muted small">{t("adminAuditHelp")}</p>
      <form className="card admin-audit-filters" onSubmit={onSubmit} aria-label={t("adminAuditFilters")}>
        <label>
          {t("cedula")}
          <input inputMode="numeric" maxLength={13} value={draft.cedula} onChange={set("cedula")} placeholder="00100000001" />
        </label>
        <label>
          {t("accessLogActorType")}
          <select value={draft.actorType} onChange={set("actorType")}>
            <option value="">{t("accessLogAny")}</option>
            {(Object.keys(ACTOR_TYPE_LABELS) as AccountRole[]).map((k) => (
              <option key={k} value={k}>
                {ACTOR_TYPE_LABELS[k][l]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("accessLogActorId")}
          <input maxLength={100} value={draft.actorId} onChange={set("actorId")} placeholder="doc-… / fac-…" />
        </label>
        <label>
          {t("accessLogAction")}
          <select value={draft.action} onChange={set("action")}>
            <option value="">{t("accessLogAny")}</option>
            {(Object.keys(ACCESS_ACTION_LABELS) as AccessLogAction[]).map((k) => (
              <option key={k} value={k}>
                {ACCESS_ACTION_LABELS[k][l]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("accessLogFrom")}
          <input type="date" value={draft.from} onChange={set("from")} />
        </label>
        <label>
          {t("accessLogTo")}
          <input type="date" value={draft.to} onChange={set("to")} />
        </label>
        <div className="admin-audit-filters__actions">
          <button type="submit" className="btn btn-primary btn-small">
            {t("accessLogApply")}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={() => {
              setDraft(EMPTY_FILTERS);
              setQuery({ ...EMPTY_FILTERS, page: 1 });
            }}
          >
            {t("accessLogClear")}
          </button>
        </div>
      </form>
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {!data && !error && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
      {data && (
        <>
          {data.items.length === 0 ? <p className="muted">{t("accessLogEmpty")}</p> : <AccessLogTable items={data.items} showPatient />}
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setQuery((q) => ({ ...q, page: p }))} />
        </>
      )}
    </section>
  );
}

/**
 * Folder-style collapsible: one compact header row (chevron/folder icon, title, count badge),
 * CLOSED by default; click toggles, aria-expanded/aria-controls for screen readers.
 */
export function AccessFolder({
  id,
  title,
  count,
  children,
  testId,
  defaultOpen = false,
}: {
  id: string;
  title: string;
  count: number | null;
  children: ReactNode;
  testId?: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={open ? "card access-folder is-open" : "card access-folder"} data-testid={testId}>
      <button
        type="button"
        className="access-folder__header"
        aria-expanded={open}
        aria-controls={`${id}-body`}
        id={`${id}-title`}
        onClick={() => setOpen((v) => !v)}
        data-testid="access-folder-toggle"
      >
        <span className="access-folder__chevron" aria-hidden="true">{open ? "▾" : "▸"}</span>
        <span className="access-folder__icon" aria-hidden="true">{open ? "📂" : "📁"}</span>
        <span className="access-folder__title">{title}</span>
        {count !== null && <span className="access-folder__count badge">({count})</span>}
      </button>
      <div id={`${id}-body`} role="region" aria-labelledby={`${id}-title`} hidden={!open} className="access-folder__body">
        {open ? children : null}
      </div>
    </section>
  );
}

/** Patient "Quién vio mi historial". */
export function MyAccessLog({ token, onAuthError }: { token: string; onAuthError: () => void }) {
  const { t } = useI18n();
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AccessLogPage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    emrApi
      .myAccessLog(token, page)
      .then((d) => live && setData(d))
      .catch((err) => {
        if (!live) return;
        if (err instanceof ApiError && err.status === 401) return onAuthError();
        setError(err instanceof ApiError ? err.message : t("errorGeneric"));
      });
    return () => {
      live = false;
    };
  }, [token, page, onAuthError, t]);

  if (error) return <StatusMessage kind="error">{error}</StatusMessage>;
  if (!data) return <StatusMessage kind="loading">{t("loading")}</StatusMessage>;
  return (
    <AccessFolder id="my-access-log" title={t("recordAccessTitle")} count={data.total} testId="my-access-log">
      {data.items.length === 0 ? <p className="muted">{t("myAccessLogEmpty")}</p> : <AccessLogTable items={data.items} showPatient={false} />}
      {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      <MisuseReport token={token} />
    </AccessFolder>
  );
}

/** "Reportar acceso indebido": stored as a ProblemReport (type access_misuse), listed in /admin → Reportes. */
function MisuseReport({ token }: { token: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await api.submitProblemReport({ type: "access_misuse", description: text.trim(), pageUrl: window.location.href }, token);
      setMsg({ kind: "success", text: "Reporte enviado. El equipo de DoctoresRD lo revisará." });
      setText("");
      setOpen(false);
    } catch (err) {
      setMsg({ kind: "error", text: err instanceof ApiError ? err.message : "No se pudo enviar el reporte." });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack-form" data-testid="misuse-report">
      {msg && <StatusMessage kind={msg.kind}>{msg.text}</StatusMessage>}
      {!open ? (
        <button type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>
          Reportar acceso indebido
        </button>
      ) : (
        <form onSubmit={submit} className="stack-form">
          <label>
            Describe qué acceso consideras indebido (fecha, quién y por qué):
            <textarea required minLength={10} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <button type="submit" className="btn btn-primary" disabled={busy || text.trim().length < 10}>
            {busy ? "Enviando…" : "Enviar reporte"}
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => setOpen(false)}>
            Cancelar
          </button>
        </form>
      )}
    </div>
  );
}

/**
 * "Accesos al expediente": who opened a patient's record (read-only; same table as the patient's
 * "Quién vio mi historial"). Used in the doctor's record view and the admin patient detail.
 */
export function RecordAccessLogSection({
  load,
  refreshKey,
  onAuthError,
}: {
  load: (page: number) => Promise<AccessLogPage>;
  refreshKey?: unknown;
  onAuthError?: () => void;
}) {
  const { t } = useI18n();
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AccessLogPage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setError(null);
    load(page)
      .then((d) => live && setData(d))
      .catch((err) => {
        if (!live) return;
        if (err instanceof ApiError && err.status === 401 && onAuthError) return onAuthError();
        setError(err instanceof ApiError ? err.message : t("errorGeneric"));
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, refreshKey]);

  return (
    <AccessFolder id="record-access" title={t("recordAccessTitle")} count={data ? data.total : null} testId="record-access-log">
      <p className="muted small">{t("recordAccessHelp")}</p>
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {!data && !error && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
      {data && (data.items.length === 0 ? <p className="muted">{t("recordAccessEmpty")}</p> : <AccessLogTable items={data.items} showPatient={false} />)}
      {data && data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </AccessFolder>
  );
}
