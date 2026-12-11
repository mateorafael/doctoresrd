/**
 * Admin event log with filters and paging.
 */
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api, ApiError, type AdminEventsParams } from "../api/client";
import type { DictKey } from "../i18n/dict";
import { useI18n } from "../i18n/context";
import { fillTemplate } from "../utils/bookingCancel";
import { DR_TIME_ZONE } from "../utils/drTime";
import {
  EVENT_TYPES,
  EVENT_TYPE_LABELS,
  type AdminEventsSummary,
  type AppEvent,
  type EventLevel,
} from "../utils/events";
import { StatusMessage } from "./StatusMessage";

/** Event log filters. */
export type LogFilters = {
  level: "" | EventLevel;
  type: string;
  doctorId: string;
  q: string;
  from: string;
  to: string;
};

/** Empty filters. */
export const EMPTY_LOG_FILTERS: LogFilters = { level: "", type: "", doctorId: "", q: "", from: "", to: "" };

const LOG_PAGE_SIZE = 50;

const LEVEL_KEY: Record<EventLevel, DictKey> = {
  info: "logLevelInfo",
  warn: "logLevelWarn",
  error: "logLevelError",
};

/** Event time in Dominican time with seconds: "25 sep 2026, 9:05:12 a. m.". */
export function formatEventTime(iso: string, lang: "es" | "en"): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(lang === "es" ? "es-DO" : "en-US", {
    timeZone: DR_TIME_ZONE,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  })
    .format(d)
    .replace(/\u202f|\u00a0/g, " ");
}

/** Filters to API params. */
export function filtersToParams(f: LogFilters, page = 1): AdminEventsParams {
  return {
    level: f.level || undefined,
    type: f.type || undefined,
    doctorId: f.doctorId || undefined,
    q: f.q.trim() || undefined,
    from: f.from || undefined,
    to: f.to || undefined,
    page,
    pageSize: LOG_PAGE_SIZE,
  };
}

/**
 * Optimistic local update when an unread row is opened: the row loses its dot and
 * the badge count goes down by one (the server's answer then confirms it).
 */
export function markEventReadLocally(
  events: AppEvent[],
  summary: AdminEventsSummary | null,
  id: string
): { changed: boolean; events: AppEvent[]; summary: AdminEventsSummary | null } {
  const ev = events.find((e) => e.id === id);
  if (!ev?.unread) return { changed: false, events, summary };
  return {
    changed: true,
    events: events.map((e) => (e.id === id ? { ...e, unread: false } : e)),
    summary:
      summary && typeof summary.unreadErrorsLast24h === "number"
        ? { ...summary, unreadErrorsLast24h: Math.max(0, summary.unreadErrorsLast24h - 1) }
        : null,
  };
}

type ListProps = {
  events: AppEvent[];
  doctorNames: Record<string, string>;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  copiedId: string | null;
  onCopy: (requestId: string) => void;
};

/** Presentational list (newest first). Rows on desktop, cards on phones (CSS). */
export function AdminEventsList({ events, doctorNames, expanded, onToggle, copiedId, onCopy }: ListProps) {
  const { t, lang } = useI18n();
  const labels = EVENT_TYPE_LABELS[lang];
  return (
    <ul className="event-list">
      {events.map((e) => {
        const open = expanded.has(e.id);
        return (
          <li
            key={e.id}
            className={`event-row event-row--${e.level}${open ? " is-open" : ""}${e.unread ? " is-unread" : ""}`}
          >
            <button
              type="button"
              className="event-row__head"
              aria-expanded={open}
              aria-label={open ? t("logHideDetails") : t("logShowDetails")}
              onClick={() => onToggle(e.id)}
            >
              <span className="event-row__time">
                {e.unread && (
                  <span
                    className="event-unread-dot"
                    data-testid="event-unread-dot"
                    role="img"
                    aria-label={t("logUnread")}
                    title={t("logUnread")}
                  />
                )}
                {formatEventTime(e.createdAt, lang)}
              </span>
              <span className={`event-level event-level--${e.level}`}>{t(LEVEL_KEY[e.level])}</span>
              <span className="event-row__type">{labels[e.type] ?? e.type}</span>
              <span className="event-row__summary">{e.summary}</span>
              <span className="event-row__chevron" aria-hidden>
                {open ? "▴" : "▾"}
              </span>
            </button>
            {open && (
              <div className="event-row__details">
                <dl className="event-meta small">
                  <div>
                    <dt>{t("logRequestId")}</dt>
                    <dd>
                      {e.requestId ? (
                        <>
                          <code className="event-reqid">{e.requestId}</code>{" "}
                          <button
                            type="button"
                            className="btn btn-secondary btn-small event-copy"
                            onClick={() => onCopy(e.requestId!)}
                          >
                            {copiedId === e.requestId ? t("logCopied") : t("logCopy")}
                          </button>
                        </>
                      ) : (
                        "—"
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("logType")}</dt>
                    <dd>
                      <code>{e.type}</code>
                    </dd>
                  </div>
                  {e.doctorId && (
                    <div>
                      <dt>{t("logDoctor")}</dt>
                      <dd>
                        {doctorNames[e.doctorId] ? `${doctorNames[e.doctorId]} (${e.doctorId})` : e.doctorId}
                      </dd>
                    </div>
                  )}
                  {e.actorId && (
                    <div>
                      <dt>{t("logUser")}</dt>
                      <dd>
                        {e.actorId}
                        {e.actorRole ? ` (${e.actorRole})` : ""}
                      </dd>
                    </div>
                  )}
                </dl>
                {e.details && Object.keys(e.details).length > 0 && (
                  <>
                    <p className="muted small event-details-label">{t("logDetails")}</p>
                    <pre className="event-details">{JSON.stringify(e.details, null, 2)}</pre>
                  </>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

type FiltersProps = {
  /** Phones: filters start folded behind a "Filtros" button (CSS only hides them ≤ 640px). */
  collapsed?: boolean;
  value: LogFilters;
  onChange: (next: LogFilters) => void;
  onSubmit: () => void;
  onClear: () => void;
  doctors: Array<{ id: string; name: string }>;
};

/** Filter form. */
function AdminEventsFilters({ collapsed, value, onChange, onSubmit, onClear, doctors }: FiltersProps) {
  const { t, lang } = useI18n();
  const labels = EVENT_TYPE_LABELS[lang];
  const set = (k: keyof LogFilters) => (v: string) => onChange({ ...value, [k]: v } as LogFilters);
  return (
    <form
      id="event-filters"
      className={`event-filters card${collapsed ? " is-collapsed" : ""}`}
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <label>
        {t("logFilterLevel")}
        <select value={value.level} onChange={(e) => set("level")(e.target.value)}>
          <option value="">{t("logFilterAll")}</option>
          <option value="error">{t("logLevelError")}</option>
          <option value="warn">{t("logLevelWarn")}</option>
          <option value="info">{t("logLevelInfo")}</option>
        </select>
      </label>
      <label>
        {t("logFilterType")}
        <select value={value.type} onChange={(e) => set("type")(e.target.value)}>
          <option value="">{t("logFilterAll")}</option>
          {EVENT_TYPES.map((type) => (
            <option key={type} value={type}>
              {labels[type]}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t("logFilterDoctor")}
        <select value={value.doctorId} onChange={(e) => set("doctorId")(e.target.value)}>
          <option value="">{t("logFilterAll")}</option>
          {doctors.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </label>
      <label className="event-filters__search">
        {t("logFilterSearch")}
        <input type="search" value={value.q} onChange={(e) => set("q")(e.target.value)} maxLength={200} />
      </label>
      <label>
        {t("logFilterFrom")}
        <input type="date" value={value.from} onChange={(e) => set("from")(e.target.value)} />
      </label>
      <label>
        {t("logFilterTo")}
        <input type="date" value={value.to} onChange={(e) => set("to")(e.target.value)} />
      </label>
      <div className="event-filters__actions">
        <button type="submit" className="btn btn-primary">
          {t("logApply")}
        </button>
        <button type="button" className="btn btn-secondary" onClick={onClear}>
          {t("logClear")}
        </button>
      </div>
    </form>
  );
}

/** Admin "Registro": loads /admin/events with filters, pagination and expandable rows. */
export function AdminEventsPanel({
  token,
  doctors,
  summary,
  initialFilters,
  onAuthError,
  onRefreshSummary,
  onSummary,
}: {
  token: string;
  doctors: Array<{ id: string; name: string }>;
  summary: AdminEventsSummary | null;
  initialFilters?: Partial<LogFilters>;
  onAuthError: () => void;
  onRefreshSummary?: () => void;
  /** Updated summary after marking events read (live badge). */
  onSummary?: (summary: AdminEventsSummary) => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<LogFilters>({ ...EMPTY_LOG_FILTERS, ...initialFilters });
  const [applied, setApplied] = useState<LogFilters>({ ...EMPTY_LOG_FILTERS, ...initialFilters });
  const [events, setEvents] = useState<AppEvent[] | null>(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const activeFilters = Object.values(applied).filter(Boolean).length;
  const [filtersOpen, setFiltersOpen] = useState(activeFilters > 0);

  const doctorNames = useMemo(() => Object.fromEntries(doctors.map((d) => [d.id, d.name])), [doctors]);

  const load = useCallback(
    async (filters: LogFilters, nextPage: number) => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.listAdminEvents(token, filtersToParams(filters, nextPage));
        setEvents((prev) => (nextPage === 1 ? res.items : [...(prev ?? []), ...res.items]));
        setPage(res.page);
        setTotal(res.total);
        setHasMore(res.hasMore);
      } catch (e) {
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
          onAuthError();
          return;
        }
        setError(e instanceof ApiError ? e.message : t("errorGeneric"));
      } finally {
        setLoading(false);
      }
    },
    [token, onAuthError, t]
  );

  useEffect(() => {
    void load(applied, 1);
  }, [applied, load]);

  function refresh() {
    void load(applied, 1);
    onRefreshSummary?.();
  }

  /** Opening an unread row marks it read (server-side, per admin) and lowers the badge by one. */
  function markRead(id: string) {
    const local = markEventReadLocally(events ?? [], summary, id);
    if (!local.changed) return;
    setEvents(local.events);
    if (local.summary) onSummary?.(local.summary);
    api
      .markAdminEventsRead(token, [id])
      .then((next) => onSummary?.(next))
      .catch((e) => {
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) onAuthError();
        else setEvents((prev) => prev?.map((x) => (x.id === id ? { ...x, unread: true } : x)) ?? prev);
      });
  }

  function toggle(id: string) {
    if (!expanded.has(id)) markRead(id);
    setExpanded((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function copy(requestId: string) {
    try {
      await navigator.clipboard.writeText(requestId);
    } catch {
      /* clipboard blocked: the id is still selectable on screen */
    }
    setCopiedId(requestId);
    window.setTimeout(() => setCopiedId((c) => (c === requestId ? null : c)), 1500);
  }

  return (
    <section className="event-panel">
      <div className="page-head" style={{ marginBottom: "0.5rem" }}>
        <h2 style={{ margin: 0, fontSize: "1.1rem" }}>
          {t("logTitle")}{" "}
          {events && <span className="badge">{fillTemplate(t("logCount"), { n: String(total) })}</span>}
        </h2>
        <button type="button" className="btn btn-secondary" onClick={refresh} disabled={loading}>
          {t("logRefresh")}
        </button>
      </div>
      <p className="muted small">{t("logIntro")}</p>
      {summary && (
        <p className="muted small">{summary.storage === "memory" ? t("logMemoryNote") : t("logDbNote")}</p>
      )}
      <button
        type="button"
        className="btn btn-secondary event-filters-toggle"
        aria-expanded={filtersOpen}
        aria-controls="event-filters"
        onClick={() => setFiltersOpen((o) => !o)}
      >
        {t("logFilters")}
        {activeFilters > 0 ? ` (${activeFilters})` : ""} {filtersOpen ? "▴" : "▾"}
      </button>
      <AdminEventsFilters
        collapsed={!filtersOpen}
        value={draft}
        onChange={setDraft}
        onSubmit={() => setApplied({ ...draft })}
        onClear={() => {
          setDraft(EMPTY_LOG_FILTERS);
          setApplied(EMPTY_LOG_FILTERS);
        }}
        doctors={doctors}
      />
      {loading && !events && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {events && events.length === 0 && !loading && <p className="muted">{t("logEmpty")}</p>}
      {events && events.length > 0 && (
        <AdminEventsList
          events={events}
          doctorNames={doctorNames}
          expanded={expanded}
          onToggle={toggle}
          copiedId={copiedId}
          onCopy={(id) => void copy(id)}
        />
      )}
      {hasMore && (
        <button
          type="button"
          className="btn btn-secondary event-more"
          disabled={loading}
          onClick={() => void load(applied, page + 1)}
        >
          {loading ? t("loading") : t("logLoadMore")}
        </button>
      )}
    </section>
  );
}
