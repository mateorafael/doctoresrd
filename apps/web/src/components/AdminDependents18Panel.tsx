/**
 * Admin "Dependientes 18+": dependents who already turned 18 (Dominican calendar) and were not
 * migrated yet. Read-only list with counter, search and sort; "Ver perfil" opens the existing
 * admin user detail. The API audits every view and only returns the cédula masked.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ApiError } from "../api/client";
import { emrApi, type OverdueDependentsPage } from "../api/emr";
import { useI18n } from "../i18n/context";
import { AdminUserDetailView } from "./AdminUsersPanel";
import { StatusMessage } from "./StatusMessage";

/** Admin list of dependents who turned 18. */
export function AdminDependents18Panel({ token, onAuthError }: { token: string; onAuthError: () => void }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState({ q: "", sort: "overdue_desc" });
  const [query, setQuery] = useState({ q: "", sort: "overdue_desc", page: 1 });
  const [data, setData] = useState<OverdueDependentsPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const fail = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) return onAuthError();
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    },
    [onAuthError, t]
  );

  useEffect(() => {
    if (open) return;
    let live = true;
    setError(null);
    emrApi
      .adminDependents18(token, query)
      .then((d) => live && setData(d))
      .catch((e) => live && fail(e));
    return () => {
      live = false;
    };
  }, [token, query, open, fail]);

  if (open) return <AdminUserDetailView token={token} type="patient" id={open} onBack={() => setOpen(null)} onAuthError={onAuthError} />;

  return (
    <section aria-labelledby="admin-dep18-title">
      <h2 id="admin-dep18-title" className="section-title">
        {t("adminDep18Title")}
      </h2>
      <p className="muted small">{t("adminDep18Help")}</p>
      <ul className="admin-user-counters">
        <li className="card admin-user-counter" data-counter="dep18">
          <span className="small muted">{t("adminDep18Tab")}</span>
          <strong className="admin-user-counter__n">{data ? data.counter : "…"}</strong>
          {data && <span className="small muted">{t("adminDep18Counter").replace("{n}", String(data.counter))}</span>}
        </li>
      </ul>
      <form
        className="card admin-audit-filters"
        aria-label={t("adminDep18Title")}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          setQuery({ ...draft, page: 1 });
        }}
      >
        <label>
          {t("adminDep18Search")}
          <input type="search" maxLength={100} value={draft.q} onChange={(e) => setDraft({ ...draft, q: e.target.value })} />
        </label>
        <label>
          {t("adminUsersSort")}
          <select value={draft.sort} onChange={(e) => setDraft({ ...draft, sort: e.target.value })}>
            <option value="overdue_desc">{t("adminDep18SortOverdue")}</option>
            <option value="overdue_asc">{t("adminDep18SortRecent")}</option>
            <option value="name">{t("adminDep18SortName")}</option>
          </select>
        </label>
        <div className="admin-audit-filters__actions">
          <button type="submit" className="btn btn-primary">
            {t("adminUsersSearch")}
          </button>
        </div>
      </form>
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {!data && !error && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
      {data && data.items.length === 0 && <p className="muted">{t("adminDep18Empty")}</p>}
      {data && data.items.length > 0 && (
        <ul className="admin-facilities admin-users">
          {data.items.map((r) => (
            <li key={r.id} className="card admin-facility" data-user-id={r.id} data-dep18>
              <div className="admin-facility__head">
                <strong>{r.name}</strong>
                <span className="badge badge-warn">
                  {r.daysOverdue > 0 ? t("adminDep18Overdue").replace("{n}", String(r.daysOverdue)) : t("adminDep18OverdueToday")}
                </span>
              </div>
              <p className="small muted admin-user__meta">
                {t("adminDep18Birth")}: {r.birthDate} · {t("adminDep18Age")}: {r.age} · {t("adminDep18Turned")}: {r.turned18On}
              </p>
              <p className="small muted">
                {t("adminDep18Guardian")}: {r.guardianName ? (r.guardianType === "doctor" ? `${r.guardianName} (${t("adminDep18GuardianDoctor")})` : r.guardianName) : "—"} ·{" "}
                {t("adminDep18Cedula")}: {r.cedulaMasked ?? t("adminDep18NoCedula")}
              </p>
              <div className="admin-facility__actions">
                <button type="button" className="btn btn-secondary btn-small" onClick={() => setOpen(r.id)}>
                  {t("adminDep18Open")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {data && data.pages > 1 && (
        <div className="admin-filter" role="group">
          <button type="button" className="btn btn-secondary btn-small" disabled={data.page <= 1} onClick={() => setQuery((q) => ({ ...q, page: data.page - 1 }))}>
            ← {t("accessLogPrev")}
          </button>
          <span className="small">{data.page} / {data.pages}</span>
          <button type="button" className="btn btn-secondary btn-small" disabled={data.page >= data.pages} onClick={() => setQuery((q) => ({ ...q, page: data.page + 1 }))}>
            {t("accessLogNext")} →
          </button>
        </div>
      )}
    </section>
  );
}
