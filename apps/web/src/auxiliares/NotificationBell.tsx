/**
 * Notification bell with unread count.
 */
import { useCallback, useEffect, useState } from "react";
import { fetchNotifications, formatDr, isOwnerSession, markNotificationsRead, type NotificationsPage } from "./api";

/** Bell with unread count (Auxiliares, behind VITE_AUXILIARES_ENABLED). Polls every 60 s. */
export function NotificationBell({ sessionKey }: { sessionKey: string | null }) {
  const [data, setData] = useState<NotificationsPage | null>(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => {
    if (!isOwnerSession()) return setData(null);
    fetchNotifications().then(setData, () => setData(null));
  }, []);
  useEffect(() => {
    load();
    const t = window.setInterval(load, 60_000);
    return () => window.clearInterval(t);
  }, [load, sessionKey]);
  if (!data) return null;
  const markAll = async () => {
    await markNotificationsRead({ all: true }).catch(() => undefined);
    load();
  };
  return (
    <div className="notif-bell">
      <button type="button" className="lang-toggle" aria-expanded={open} aria-label={`Notificaciones: ${data.unread} sin leer`} onClick={() => setOpen((o) => !o)}>
        🔔{data.unread > 0 ? <span className="notif-count"> {data.unread}</span> : null}
      </button>
      {open ? (
        <div className="notif-panel" role="dialog" aria-label="Notificaciones">
          {data.items.length === 0 ? <p>No tienes notificaciones.</p> : null}
          <ul>
            {data.items.map((n) => (
              <li key={n.id} className={n.readAt ? "" : "unread"}>
                <strong>{n.title}</strong> <small>{formatDr(n.createdAt)}</small>
              </li>
            ))}
          </ul>
          {data.unread > 0 ? (
            <button className="btn btn-secondary btn-small" type="button" onClick={markAll}>
              Marcar todas como leídas
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
