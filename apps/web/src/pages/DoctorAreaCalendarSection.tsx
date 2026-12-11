/** Google Calendar connect/disconnect card. Split out of DoctorAreaPage.tsx (pure refactor, no behavior change). */
import { StatusMessage } from "../components/StatusMessage";
import type { DoctorAreaView } from "./useDoctorArea";

/** Google Calendar section of the doctor area. */
export function DoctorAreaCalendarSection({ v }: { v: DoctorAreaView }) {
  const { calendarBusy, calendarErr, calendarMsg, calendarStatus, onConnectCalendar, onDisconnectCalendar, t } = v;
  return (
    <section className="card">
      <h2>{t("calendarTitle")}</h2>
      <p className="muted small">{t("calendarHint")}</p>
      <p className="muted small">
        {calendarStatus?.connected ? (
          <>
            {t("calendarConnectedAs")}: <strong>{calendarStatus.email}</strong>
          </>
        ) : (
          t("calendarNotConnected")
        )}
      </p>
      {calendarStatus?.configured === false && !calendarStatus.connected && (
        <StatusMessage kind="error">{t("calendarNotConfigured")}</StatusMessage>
      )}
      {calendarStatus?.fake && (
        <p className="muted small">{t("calendarFakeNote")}</p>
      )}
      <div className="row-actions" style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
        {!calendarStatus?.connected ? (
          <button
            type="button"
            className="btn btn-primary"
            disabled={calendarBusy || calendarStatus?.configured === false}
            onClick={() => void onConnectCalendar()}
          >
            {calendarBusy ? t("calendarBusy") : t("calendarConnect")}
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-secondary"
            disabled={calendarBusy}
            onClick={() => void onDisconnectCalendar()}
          >
            {calendarBusy ? t("loading") : t("calendarDisconnect")}
          </button>
        )}
      </div>
      {calendarErr && <StatusMessage kind="error">{calendarErr}</StatusMessage>}
      {calendarMsg && (
        <StatusMessage kind="success">{calendarMsg}</StatusMessage>
      )}
    </section>
  );
}
