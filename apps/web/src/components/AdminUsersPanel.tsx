/**
 * Admin "Usuarios" (hidden admin panel, /admin?tab=usuarios): counters, one list of
 * every user (patients incl. unclaimed, doctors, laboratories, pharmacies) with type /
 * status filters, server-side search, signup sort and pagination, and a detail view
 * with the admin actions (password-reset email, edit cédula / birth date / phone /
 * email). The API audits every view and edit; the reset link is never shown here.
 */
import { RecordAccessLogSection } from "./AccessLog";
import { formatWhatsappDisplay, normalizeWhatsapp } from "../utils/whatsapp";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ApiError } from "../api/client";
import {
  emrApi,
  type AdminUserCounts,
  type AdminUserDetail,
  type AdminUserEdit,
  type AdminUserRow,
  type AdminUsersPage,
  type AdminUsersQuery,
  type AdminUserType,
} from "../api/emr";
import { useI18n } from "../i18n/context";
import type { DictKey } from "../i18n/dict";
import { formatDrDateTime } from "../utils/drTime";
import { StatusMessage } from "./StatusMessage";
import { AdminPurgeUser } from "./AdminPurgeUser";

const USER_TYPE_LABEL: Record<AdminUserType, DictKey> = {
  patient: "adminUsersCountPatients",
  doctor: "adminUsersCountDoctors",
  laboratory: "adminUsersCountLabs",
  pharmacy: "adminUsersCountPharmacies",
};
const STATUS_LABEL: Record<string, DictKey> = {
  verified: "adminUsersVerified",
  pending: "adminUsersPending",
  rejected: "adminUsersRejected",
  none: "adminUsersNoExequatur",
};

/** Counters per account type. */
export function AdminUserCounters({ counts }: { counts: AdminUserCounts | null }) {
  const { t } = useI18n();
  const items: Array<{ key: string; label: string; n: number | null; sub?: string }> = [
    { key: "total", label: t("adminUsersCountTotal"), n: counts?.total ?? null },
    {
      key: "patients",
      label: t("adminUsersCountPatients"),
      n: counts?.patients ?? null,
      sub: counts
        ? [
            counts.unclaimedPatients > 0 ? t("adminUsersCountUnclaimed").replace("{n}", String(counts.unclaimedPatients)) : "",
            counts.dependents > 0 ? t("adminUsersCountDependents").replace("{n}", String(counts.dependents)) : "",
          ]
            .filter(Boolean)
            .join(" · ") || undefined
        : undefined,
    },
    { key: "doctors", label: t("adminUsersCountDoctors"), n: counts?.doctors ?? null },
    { key: "labs", label: t("adminUsersCountLabs"), n: counts?.laboratories ?? null },
    { key: "pharmacies", label: t("adminUsersCountPharmacies"), n: counts?.pharmacies ?? null },
  ];
  return (
    <ul className="admin-user-counters" aria-label={t("adminUsersTitle")}>
      {items.map((i) => (
        <li key={i.key} className="card admin-user-counter" data-counter={i.key}>
          <span className="small muted">{i.label}</span>
          <strong className="admin-user-counter__n">{i.n === null ? "…" : i.n}</strong>
          {i.sub && <span className="small muted">{i.sub}</span>}
        </li>
      ))}
    </ul>
  );
}

/** User list table. */
export function AdminUsersList({ rows, onOpen }: { rows: AdminUserRow[]; onOpen: (row: AdminUserRow) => void }) {
  const { t, lang } = useI18n();
  if (rows.length === 0) return <p className="muted">{t("adminUsersEmpty")}</p>;
  return (
    <ul className="admin-facilities admin-users">
      {rows.map((u) => (
        <li key={`${u.type}:${u.id}`} className="card admin-facility" data-user-id={u.id}>
          <div className="admin-facility__head">
            <strong>{u.name}</strong>
            <span className="badge">{t(USER_TYPE_LABEL[u.type])}</span>
            {u.verificationStatus && <span className={`emr-status emr-status--${u.verificationStatus}`}>{t(STATUS_LABEL[u.verificationStatus] ?? "adminUsersNoExequatur")}</span>}
            {u.dependent && <span className="badge badge-warn" data-dependent-badge>{t("adminUsersDependent")}</span>}
            {u.type === "patient" && !u.claimed && !u.dependent && <span className="badge">{t("adminUsersClaimedNo")}</span>}
            {!u.active && <span className="badge">{t("adminUsersActiveNo")}</span>}
          </div>
          <p className="small muted admin-user__meta">
            {[u.email, u.phone, u.cedulaMasked, u.rnc ? `RNC ${u.rnc}` : null, u.exequatur ? `Exequátur ${u.exequatur}` : null]
              .filter(Boolean)
              .join(" · ") || "—"}
          </p>
          <p className="small muted">
            {t("adminUsersSignup")}: {u.createdAt ? formatDrDateTime(u.createdAt, lang) : "—"}
          </p>
          <div className="admin-facility__actions">
            <button type="button" className="btn btn-secondary btn-small" onClick={() => onOpen(u)}>
              {t("adminUsersOpen")}
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Pagination controls. */
function Pager({ page, pages, total, onPage }: { page: number; pages: number; total: number; onPage: (p: number) => void }) {
  const { t } = useI18n();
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

/** User list filters. */
export function AdminUserFilters({
  draft,
  onChange,
  onSubmit,
}: {
  draft: AdminUsersQuery;
  onChange: (next: AdminUsersQuery) => void;
  onSubmit: () => void;
}) {
  const { t } = useI18n();
  const set = (k: keyof AdminUsersQuery) => (e: { target: { value: string } }) => onChange({ ...draft, [k]: e.target.value } as AdminUsersQuery);
  return (
    <form
      className="card admin-audit-filters"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        onSubmit();
      }}
      aria-label={t("adminUsersSearch")}
    >
      <label style={{ gridColumn: "1 / -1" }}>
        {t("adminUsersSearch")}
        <input type="search" maxLength={100} value={draft.q ?? ""} onChange={set("q")} placeholder={t("adminUsersSearchHelp")} autoCapitalize="none" autoCorrect="off" />
      </label>
      <label>
        {t("adminUsersType")}
        <select value={draft.type ?? ""} onChange={set("type")}>
          <option value="">{t("adminUsersAll")}</option>
          {(Object.keys(USER_TYPE_LABEL) as AdminUserType[]).map((k) => (
            <option key={k} value={k}>
              {t(USER_TYPE_LABEL[k])}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t("adminUsersVerification")}
        <select value={draft.status ?? ""} onChange={set("status")}>
          <option value="">{t("adminUsersAll")}</option>
          {["verified", "pending", "rejected", "none"].map((k) => (
            <option key={k} value={k}>
              {t(STATUS_LABEL[k]!)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t("adminUsersClaimed")}
        <select value={draft.claimed ?? ""} onChange={set("claimed")}>
          <option value="">{t("adminUsersAll")}</option>
          <option value="claimed">{t("adminUsersClaimedYes")}</option>
          <option value="unclaimed">{t("adminUsersClaimedNo")}</option>
        </select>
      </label>
      <label>
        {t("adminUsersDependent")}
        <select value={draft.dependent ?? ""} onChange={set("dependent")}>
          <option value="">{t("adminUsersAll")}</option>
          <option value="dependent">{t("adminUsersDependent")}</option>
          <option value="regular">{t("adminUsersRegular")}</option>
        </select>
      </label>
      <label>
        {t("adminUsersActive")}
        <select value={draft.active ?? ""} onChange={set("active")}>
          <option value="">{t("adminUsersAll")}</option>
          <option value="active">{t("adminUsersActiveYes")}</option>
          <option value="inactive">{t("adminUsersActiveNo")}</option>
        </select>
      </label>
      <label>
        {t("adminUsersSort")}
        <select value={draft.sort ?? "signup_desc"} onChange={set("sort")}>
          <option value="signup_desc">{t("adminUsersSortNewest")}</option>
          <option value="signup_asc">{t("adminUsersSortOldest")}</option>
        </select>
      </label>
      <div className="admin-audit-filters__actions">
        <button type="submit" className="btn btn-primary btn-small">
          {t("adminUsersSearch")}
        </button>
      </div>
    </form>
  );
}

/** Detail + admin actions. */
export function AdminUserDetailView({
  token,
  type,
  id,
  onBack,
  onAuthError,
}: {
  token: string;
  type: AdminUserType;
  id: string;
  onBack: () => void;
  onAuthError: () => void;
}) {
  const { t, lang } = useI18n();
  const [detail, setDetail] = useState<AdminUserDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ cedula: "", birthDate: "", phone: "", email: "", whatsapp: "", whatsappPublic: false });

  const fill = (d: AdminUserDetail) =>
    setForm({ cedula: d.cedula ?? "", birthDate: d.birthDate ?? "", phone: d.phone ?? "", email: d.email ?? "", whatsapp: d.whatsapp ? formatWhatsappDisplay(d.whatsapp) : "", whatsappPublic: d.whatsappPublic });
  const fail = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) return onAuthError();
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    },
    [onAuthError, t]
  );

  useEffect(() => {
    let live = true;
    setDetail(null);
    emrApi
      .adminUserDetail(token, type, id)
      .then((d) => {
        if (!live) return;
        setDetail(d);
        fill(d);
      })
      .catch((e) => live && fail(e));
    return () => {
      live = false;
    };
  }, [token, type, id, fail]);

  async function onSave(e: FormEvent) {
    e.preventDefault();
    if (!detail) return;
    const edit: AdminUserEdit = {};
    if (detail.editable.includes("cedula") && form.cedula.trim() !== (detail.cedula ?? "")) edit.cedula = form.cedula.trim();
    if (detail.editable.includes("birthDate") && form.birthDate.trim() !== (detail.birthDate ?? "")) edit.birthDate = form.birthDate.trim();
    if (detail.editable.includes("phone") && form.phone.trim() !== (detail.phone ?? "")) edit.phone = form.phone.trim();
    if (detail.editable.includes("email") && form.email.trim().toLowerCase() !== (detail.email ?? "")) edit.email = form.email.trim();
    if (detail.editable.includes("whatsapp")) {
      const same = normalizeWhatsapp(form.whatsapp);
      if (!(same.ok && (same.value ?? null) === detail.whatsapp)) edit.whatsapp = form.whatsapp.trim();
    }
    if (detail.editable.includes("whatsappPublic") && form.whatsappPublic !== detail.whatsappPublic) edit.whatsappPublic = form.whatsappPublic;
    setError(null);
    setMsg(null);
    if (Object.keys(edit).length === 0) return setMsg(t("adminUsersNoChanges"));
    setBusy(true);
    try {
      const d = await emrApi.adminUserEdit(token, type, id, edit);
      setDetail(d);
      fill(d);
      setMsg(t("adminUsersSaved"));
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function onReset() {
    setError(null);
    setMsg(null);
    setBusy(true);
    try {
      const r = await emrApi.adminUserPasswordReset(token, type, id);
      if (r.emailed) setMsg(t("adminUsersResetSent").replace("{email}", r.emailTo ?? ""));
      else setError(t("adminUsersResetNotSent"));
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  const can = (f: "cedula" | "birthDate" | "phone" | "email" | "whatsapp" | "whatsappPublic") => detail?.editable.includes(f) ?? false;
  const canReset = detail && (detail.type !== "patient" || detail.claimed) && Boolean(detail.email);

  return (
    <section aria-labelledby="admin-user-title">
      <button type="button" className="btn btn-secondary btn-small" onClick={onBack}>
        ← {t("adminUsersBack")}
      </button>
      <h2 id="admin-user-title" className="section-title">
        {detail ? detail.name : t("adminUsersDetail")}
      </h2>
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {msg && <StatusMessage kind="success">{msg}</StatusMessage>}
      {!detail && !error && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
      {detail && (
        <>
          <div className="card admin-facility">
            <div className="admin-facility__head">
              <span className="badge">{t(USER_TYPE_LABEL[detail.type])}</span>
              {detail.verificationStatus && <span className={`emr-status emr-status--${detail.verificationStatus}`}>{t(STATUS_LABEL[detail.verificationStatus] ?? "adminUsersNoExequatur")}</span>}
              {detail.dependent && <span className="badge badge-warn">{t("adminUsersDependent")}</span>}
              {detail.type === "patient" && !detail.claimed && !detail.dependent && <span className="badge">{t("adminUsersClaimedNo")}</span>}
              <span className="badge">{detail.active ? t("adminUsersActiveYes") : t("adminUsersActiveNo")}</span>
            </div>
            <dl className="admin-facility__ids small">
              <dt>{t("email")}</dt>
              <dd>{detail.email ?? "—"}</dd>
              <dt>{t("phone")}</dt>
              <dd>{detail.phone ?? "—"}</dd>
              {detail.type === "patient" && (
                <>
                  <dt>{t("cedula")}</dt>
                  <dd>{detail.cedula ?? "—"}</dd>
                  <dt>{t("adminUsersBirth")}</dt>
                  <dd>{detail.birthDate ?? "—"}</dd>
                </>
              )}
              {detail.rnc && (
                <>
                  <dt>RNC</dt>
                  <dd>{detail.rnc}</dd>
                </>
              )}
              {detail.type === "patient" && (
                <>
                  <dt>{t("insuranceTitle")}</dt>
                  <dd data-testid="admin-insurance">
                    {detail.insurances.length === 0
                      ? "—"
                      : detail.insurances.map((i, n) => (
                          <div key={n}>
                            {i.insurerName}
                            {i.plan ? ` · ${i.plan}` : ""} — {t("insurancePolicyShort")} {i.policyMasked} ({t(n === 0 ? "insurancePrimary" : "insuranceSecondary")})
                          </div>
                        ))}
                  </dd>
                </>
              )}
              {detail.type === "doctor" && (
                <>
                  <dt>Exequátur</dt>
                  <dd>{detail.exequatur ?? t("adminUsersNoExequatur")}</dd>
                  <dt>{t("adminUsersSpecialty")}</dt>
                  <dd>{detail.specialty ?? "—"}</dd>
                  <dt>WhatsApp</dt>
                  <dd data-testid="admin-whatsapp">
                    {detail.whatsapp ? `${formatWhatsappDisplay(detail.whatsapp)} · ${detail.whatsappPublic ? t("whatsappPublicYes") : t("whatsappPublicNo")}` : "—"}
                  </dd>
                </>
              )}
              {(detail.type === "pharmacy" || detail.type === "laboratory") && (
                <>
                  <dt>{t("adminUsersAddress")}</dt>
                  <dd>{[detail.address, detail.city].filter(Boolean).join(", ") || "—"}</dd>
                  <dt>{t("adminUsersLicense")}</dt>
                  <dd>{detail.licenseNumber ?? "—"}</dd>
                </>
              )}
              {detail.dependent && (
                <>
                  <dt>{t("adminUsersGuardian")}</dt>
                  <dd>{detail.guardianName ?? "—"}</dd>
                </>
              )}
              <dt>{t("adminUsersCreated")}</dt>
              <dd>{detail.createdAt ? formatDrDateTime(detail.createdAt, lang) : "—"}</dd>
              {detail.claimedAt && (
                <>
                  <dt>{t("adminUsersClaimedAt")}</dt>
                  <dd>{formatDrDateTime(detail.claimedAt, lang)}</dd>
                </>
              )}
            </dl>
          </div>

          {detail.type === "patient" && <RecordAccessLogSection load={(pg) => emrApi.adminPatientAccessLog(token, detail.id, pg)} onAuthError={onAuthError} />}

          <form className="card stack-form narrow" onSubmit={onSave} aria-labelledby="admin-user-edit-title">
            <h3 id="admin-user-edit-title">{t("adminUsersEdit")}</h3>
            <p className="muted small">{t("adminUsersEditHelp")}</p>
            {can("cedula") && (
              <label>
                {t("cedula")}
                <input inputMode="numeric" maxLength={13} value={form.cedula} onChange={(e) => setForm({ ...form, cedula: e.target.value })} />
              </label>
            )}
            {can("birthDate") && (
              <label>
                {t("adminUsersBirth")}
                <input inputMode="numeric" maxLength={10} placeholder="DD/MM/AAAA" value={form.birthDate} onChange={(e) => setForm({ ...form, birthDate: e.target.value })} />
              </label>
            )}
            {can("phone") && (
              <label>
                {t("phone")}
                <input type="tel" maxLength={25} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </label>
            )}
            {can("email") && (
              <label>
                {t("email")}
                <input type="email" maxLength={254} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
              </label>
            )}
            {can("whatsapp") && (
              <>
                <label>
                  WhatsApp
                  <input type="tel" maxLength={32} placeholder="+1 809 555 1234" value={form.whatsapp} onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} />
                </label>
                <label className="record-form__check">
                  <input type="checkbox" checked={form.whatsappPublic} onChange={(e) => setForm({ ...form, whatsappPublic: e.target.checked })} /> {t("whatsappShowPublic")}
                </label>
              </>
            )}
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? t("loading") : t("adminUsersSave")}
            </button>
          </form>

          <div className="card stack-form narrow">
            <p className="muted small">{detail.type === "patient" && !detail.claimed ? t("adminUsersResetUnclaimed") : t("adminUsersResetHelp")}</p>
            <button type="button" className="btn btn-secondary" disabled={busy || !canReset} onClick={() => void onReset()}>
              {t("adminUsersSendReset")}
            </button>
          </div>

          <AdminPurgeUser token={token} detail={detail} onDeleted={onBack} onAuthError={onAuthError} />
        </>
      )}
    </section>
  );
}

const EMPTY: AdminUsersQuery = { q: "", type: "", status: "", claimed: "", dependent: "", active: "", sort: "signup_desc" };

/** Admin "Usuarios" tab. */
export function AdminUsersPanel({ token, onAuthError }: { token: string; onAuthError: () => void }) {
  const { t } = useI18n();
  const [counts, setCounts] = useState<AdminUserCounts | null>(null);
  const [draft, setDraft] = useState<AdminUsersQuery>(EMPTY);
  const [query, setQuery] = useState<AdminUsersQuery>({ ...EMPTY, page: 1 });
  const [data, setData] = useState<AdminUsersPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ type: AdminUserType; id: string } | null>(null);

  const fail = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) return onAuthError();
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    },
    [onAuthError, t]
  );

  useEffect(() => {
    emrApi.adminUserCounts(token).then(setCounts).catch(fail);
  }, [token, fail]);

  useEffect(() => {
    if (open) return;
    let live = true;
    setError(null);
    emrApi
      .adminUsers(token, { ...query, pageSize: 25 })
      .then((d) => live && setData(d))
      .catch((e) => live && fail(e));
    return () => {
      live = false;
    };
  }, [token, query, open, fail]);

  if (open) {
    return <AdminUserDetailView token={token} type={open.type} id={open.id} onBack={() => setOpen(null)} onAuthError={onAuthError} />;
  }
  return (
    <section aria-labelledby="admin-users-title">
      <h2 id="admin-users-title" className="section-title">
        {t("adminUsersTitle")}
      </h2>
      <AdminUserCounters counts={counts} />
      <AdminUserFilters draft={draft} onChange={setDraft} onSubmit={() => setQuery({ ...draft, page: 1 })} />
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {!data && !error && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
      {data && (
        <>
          <AdminUsersList rows={data.items} onOpen={(u) => setOpen({ type: u.type, id: u.id })} />
          <Pager page={data.page} pages={data.pages} total={data.total} onPage={(p) => setQuery((q) => ({ ...q, page: p }))} />
        </>
      )}
    </section>
  );
}
