/**
 * Admin system health card.
 */
import type { SystemHealth } from "../api/client";
import type { DictKey } from "../i18n/dict";
import { useI18n } from "../i18n/context";
import type { AdminEventsSummary } from "../utils/events";

type Tone = "ok" | "warn" | "off" | "bad";

/** "3 d 4 h", "5 h 12 min", "8 min". */
export function formatUptime(seconds: number, lang: "es" | "en"): string {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return lang === "es" ? `${d} d ${h} h` : `${d}d ${h}h`;
  if (h > 0) return `${h} h ${m} min`;
  return `${m} min`;
}

type HealthRow = { label: DictKey; value: string; tone: Tone };

/** Rows to show. */
function healthRows(h: SystemHealth, t: (k: DictKey) => string): HealthRow[] {
  const stripe: HealthRow =
    h.billingMode === "stripe"
      ? h.stripeWebhookConfigured === false
        ? { label: "healthStripe", value: t("healthStripeNoWebhook"), tone: "warn" }
        : { label: "healthStripe", value: t("healthStripeOn"), tone: "ok" }
      : { label: "healthStripe", value: t("healthStripeFake"), tone: "warn" };
  const mail: HealthRow =
    h.mail === "configured"
      ? { label: "healthMail", value: t("healthMailOn"), tone: "ok" }
      : {
          label: "healthMail",
          value: `${t("healthMailOff")}${h.mailMissingEnv?.length ? ` (${h.mailMissingEnv.join(", ")})` : ""}`,
          tone: "warn",
        };
  const gcal: HealthRow =
    h.googleCalendar === "configured"
      ? { label: "healthGcal", value: t("healthGcalOn"), tone: "ok" }
      : h.googleCalendar === "fake"
        ? { label: "healthGcal", value: t("healthGcalFake"), tone: "warn" }
        : { label: "healthGcal", value: t("healthGcalOff"), tone: "off" };
  const geocoder: HealthRow = {
    label: "healthGeocoder",
    value: h.geocoder === "nominatim" ? "Nominatim (OpenStreetMap)" : h.geocoder,
    tone: "ok",
  };
  return [
    {
      label: "healthMode",
      value: h.dataMode === "database" ? t("healthModeDb") : t("healthModeFake"),
      tone: h.dataMode === "database" ? "ok" : "warn",
    },
    stripe,
    mail,
    gcal,
    geocoder,
  ];
}

/** Admin home card: version, uptime, data mode, integrations, errors in the last 24h. */
export function SystemHealthCard({
  health,
  summary,
  error,
  onSeeErrors,
}: {
  health: SystemHealth | null;
  summary: AdminEventsSummary | null;
  error?: string | null;
  onSeeErrors?: () => void;
}) {
  const { t, lang } = useI18n();
  const errors = summary?.errorsLast24h ?? null;
  return (
    <section className="card health-card" aria-labelledby="health-title">
      <h2 id="health-title" className="health-card__title">
        {t("healthTitle")}
      </h2>
      {error && !health ? (
        <p className="muted small">{t("healthUnavailable")}</p>
      ) : !health ? (
        <p className="muted small">{t("loading")}</p>
      ) : (
        <dl className="health-grid small">
          <div>
            <dt>{t("healthVersion")}</dt>
            <dd>
              <code title={health.commit ?? health.sourceHash ?? undefined}>{health.version}</code>
            </dd>
          </div>
          <div>
            <dt>{t("healthUptime")}</dt>
            <dd>{formatUptime(health.uptimeSeconds, lang)}</dd>
          </div>
          {healthRows(health, t).map((r) => (
            <div key={r.label}>
              <dt>{t(r.label)}</dt>
              <dd>
                <span className={`health-dot health-dot--${r.tone}`} aria-hidden /> {r.value}
              </dd>
            </div>
          ))}
          <div>
            <dt>{t("healthErrors24h")}</dt>
            <dd>
              <span className={`health-dot health-dot--${errors ? "bad" : "ok"}`} aria-hidden />{" "}
              {errors ?? "—"}
              {onSeeErrors && (
                <>
                  {" · "}
                  <button type="button" className="link-button" onClick={onSeeErrors}>
                    {t("healthSeeLog")}
                  </button>
                </>
              )}
            </dd>
          </div>
        </dl>
      )}
    </section>
  );
}
