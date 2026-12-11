/**
 * In-app notifications (bell) for doctors, facilities and staff, plus an email
 * outbox that is swept by the scheduled jobs. Notification text never includes
 * clinical details, only what is needed to open the right screen.
 */
import { randomUUID } from "node:crypto";
import { useFakeData } from "../config/dataMode";
import { getFacility } from "../data/accountStore";
import { doctorCredentials } from "../data/authStore";
import { moduleLogger } from "../observability/logger";
import { escapeHtml, sendMail } from "../services/mail";

/**
 * Generic notifications (Auxiliares B1, decision 9): bell + optional email via
 * Resend with persisted retries (no queue service: notifications.emailStatus +
 * emailNextAt, swept by a timer while AUXILIARES_ENABLED). FacilityAlert and the
 * current alerts are untouched. Payloads must not carry clinical data; emails are
 * rendered from Spanish templates by type and never include the payload as-is.
 */
const log = moduleLogger("notifications");
const MAX_EMAIL_ATTEMPTS = 5;
/** Backoff after attempt n (1-based): 1, 5, 30, 120 min. */
const BACKOFF_MIN = [1, 5, 30, 120];

/** Who receives a notification. */
export type RecipientType = "doctor" | "pharmacy" | "laboratory" | "staff";
type EmailStatus = "none" | "pending" | "sent" | "failed" | "skipped";

type NotificationRow = {
  id: string;
  recipientType: RecipientType;
  recipientId: string;
  type: string;
  payload: Record<string, unknown>;
  readAt: string | null;
  emailStatus: EmailStatus;
  emailAttempts: number;
  emailNextAt: string | null;
  createdAt: string;
};

type Template = (payload: Record<string, unknown>) => { title: string; subject: string; text: string };
const templates = new Map<string, Template>();
/** Coerces a payload value to a short string (max 200 chars) for safe rendering. */
const S = (v: unknown) => (typeof v === "string" ? v.slice(0, 200) : "");

/** Other modules register their notification types here. */
export function registerNotificationType(type: string, t: Template): void {
  templates.set(type, t);
}
registerNotificationType("system.test", (p) => ({
  title: S(p.title) || "Notificación de prueba",
  subject: "DoctoresRD: notificación de prueba",
  text: `${S(p.title) || "Notificación de prueba"}\n\nEste es un mensaje automático de DoctoresRD. No respondas a este correo.`,
}));

/** Turns a stored notification into its Spanish title/body for the UI and email. */
export function renderNotification(n: Pick<NotificationRow, "type" | "payload">) {
  const t = templates.get(n.type);
  return t ? t(n.payload) : { title: "Nueva notificación", subject: "DoctoresRD: nueva notificación", text: "Tienes una nueva notificación en DoctoresRD." };
}

type EmailResolver = (recipientId: string) => string | null | undefined;
const resolvers: Partial<Record<RecipientType, EmailResolver>> = {
  doctor: (id) => doctorCredentials.find((c) => c.doctorId === id)?.email,
  pharmacy: (id) => getFacility(id)?.email,
  laboratory: (id) => getFacility(id)?.email,
};

interface NotificationRepository {
  insert(n: NotificationRow): Promise<void>;
  list(rt: RecipientType, rid: string, offset: number, limit: number): Promise<{ items: NotificationRow[]; total: number; unread: number }>;
  markRead(rt: RecipientType, rid: string, ids: string[] | "all", at: Date): Promise<number>;
  dueEmails(now: Date, limit: number): Promise<NotificationRow[]>;
  updateEmail(id: string, patch: Pick<NotificationRow, "emailStatus" | "emailAttempts" | "emailNextAt">): Promise<void>;
}

/** In-memory notification repository (tests and demo mode). */
export class MemoryNotificationRepository implements NotificationRepository {
  rows: NotificationRow[] = [];
  async insert(n: NotificationRow) {
    this.rows.push({ ...n });
  }
  async list(rt: RecipientType, rid: string, offset: number, limit: number) {
    const mine = this.rows.filter((r) => r.recipientType === rt && r.recipientId === rid).reverse();
    return { items: mine.slice(offset, offset + limit).map((r) => ({ ...r })), total: mine.length, unread: mine.filter((r) => !r.readAt).length };
  }
  async markRead(rt: RecipientType, rid: string, ids: string[] | "all", at: Date) {
    let n = 0;
    for (const r of this.rows) {
      if (r.recipientType !== rt || r.recipientId !== rid || r.readAt) continue;
      if (ids !== "all" && !ids.includes(r.id)) continue;
      r.readAt = at.toISOString();
      n++;
    }
    return n;
  }
  async dueEmails(now: Date, limit: number) {
    return this.rows.filter((r) => r.emailStatus === "pending" && (!r.emailNextAt || Date.parse(r.emailNextAt) <= now.getTime())).slice(0, limit);
  }
  async updateEmail(id: string, patch: Pick<NotificationRow, "emailStatus" | "emailAttempts" | "emailNextAt">) {
    const r = this.rows.find((x) => x.id === id);
    if (r) Object.assign(r, patch);
  }
}

type D = {
  create(a: { data: Record<string, unknown> }): Promise<unknown>;
  findMany(a: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
  count(a: Record<string, unknown>): Promise<number>;
  updateMany(a: Record<string, unknown>): Promise<{ count: number }>;
  update(a: Record<string, unknown>): Promise<unknown>;
};
/** Date or string to ISO string (null stays null). */
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v == null ? null : String(v));
/** Maps a database row to a NotificationRow. */
function fromDb(r: Record<string, unknown>): NotificationRow {
  return { ...(r as unknown as NotificationRow), readAt: iso(r.readAt), emailNextAt: iso(r.emailNextAt), createdAt: iso(r.createdAt)! };
}
/** Postgres notification repository. */
export class PrismaNotificationRepository implements NotificationRepository {
  constructor(private readonly t: D) {}
  async insert(n: NotificationRow) {
    await this.t.create({ data: { ...n, readAt: null, emailNextAt: n.emailNextAt ? new Date(n.emailNextAt) : null, createdAt: new Date(n.createdAt) } });
  }
  async list(rt: RecipientType, rid: string, offset: number, limit: number) {
    const where = { recipientType: rt, recipientId: rid };
    const [rows, total, unread] = await Promise.all([
      this.t.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: offset, take: limit }),
      this.t.count({ where }),
      this.t.count({ where: { ...where, readAt: null } }),
    ]);
    return { items: rows.map(fromDb), total, unread };
  }
  async markRead(rt: RecipientType, rid: string, ids: string[] | "all", at: Date) {
    const r = await this.t.updateMany({
      where: { recipientType: rt, recipientId: rid, readAt: null, ...(ids === "all" ? {} : { id: { in: ids } }) },
      data: { readAt: at },
    });
    return r.count;
  }
  async dueEmails(now: Date, limit: number) {
    const rows = await this.t.findMany({
      where: { emailStatus: "pending", OR: [{ emailNextAt: null }, { emailNextAt: { lte: now } }] },
      orderBy: { createdAt: "asc" },
      take: limit,
    });
    return rows.map(fromDb);
  }
  async updateEmail(id: string, p: Pick<NotificationRow, "emailStatus" | "emailAttempts" | "emailNextAt">) {
    await this.t.update({ where: { id }, data: { ...p, emailNextAt: p.emailNextAt ? new Date(p.emailNextAt) : null } });
  }
}

let repo: NotificationRepository | null = null;
/** Current notification repository. */
export function getNotificationRepository(): NotificationRepository {
  if (!repo) {
    if (useFakeData) repo = new MemoryNotificationRepository();
    else {
       
      const { prisma } = require("../db/prisma") as typeof import("../db/prisma");
      repo = new PrismaNotificationRepository((prisma as unknown as { notification: D }).notification);
    }
  }
  return repo;
}
/** Test hook: swaps the notification repository. */
export function setNotificationRepositoryForTests(next?: NotificationRepository): NotificationRepository {
  repo = next ?? new MemoryNotificationRepository();
  return repo;
}

/** Stores a notification and, when requested, queues its email in the outbox. */
export async function notify(input: {
  recipientType: RecipientType;
  recipientId: string;
  type: string;
  payload?: Record<string, unknown>;
  email?: boolean;
  now?: Date;
}): Promise<NotificationRow> {
  const now = input.now ?? new Date();
  const row: NotificationRow = {
    id: randomUUID(),
    recipientType: input.recipientType,
    recipientId: input.recipientId,
    type: input.type,
    payload: input.payload ?? {},
    readAt: null,
    emailStatus: input.email ? "pending" : "none",
    emailAttempts: 0,
    emailNextAt: input.email ? now.toISOString() : null,
    createdAt: now.toISOString(),
  };
  await getNotificationRepository().insert(row);
  if (input.email) void processEmailOutbox(now).catch(() => {});
  return row;
}

/** "From" address for Auxiliares emails (env override, else the platform sender). */
export function auxiliariesMailFrom(env: NodeJS.ProcessEnv = process.env): string {
  return env.AUXILIARES_MAIL_FROM?.trim() || "DoctoresRD <no-responder@doctoresrd.com>";
}

let outboxQueue: Promise<void> = Promise.resolve();
/** Sends due emails; on failure reschedules with backoff, gives up after MAX_EMAIL_ATTEMPTS. */
export function processEmailOutbox(now: Date = new Date(), limit = 20): Promise<number> {
  // Serialize sweeps (single instance) so the same row is never sent twice.
  const run = outboxQueue.then(() => sweepOutbox(now, limit));
  outboxQueue = run.then(() => undefined, () => undefined);
  return run;
}

/** Sends up to limit queued emails; failures stay queued for the next sweep. */
async function sweepOutbox(now: Date, limit: number): Promise<number> {
  let sent = 0;
  try {
    const r = getNotificationRepository();
    for (const n of await r.dueEmails(now, limit)) {
      const to = resolvers[n.recipientType]?.(n.recipientId);
      if (!to) {
        await r.updateEmail(n.id, { emailStatus: "skipped", emailAttempts: n.emailAttempts, emailNextAt: null });
        continue;
      }
      const m = renderNotification(n);
      const res = await sendMail({
        to,
        from: auxiliariesMailFrom(),
        subject: m.subject,
        text: m.text,
        html: `<p>${escapeHtml(m.text).replace(/\n/g, "<br>")}</p>`,
        tag: `notification_${n.type}`.slice(0, 60),
      });
      const attempts = n.emailAttempts + 1;
      if (res.sent) {
        sent++;
        await r.updateEmail(n.id, { emailStatus: "sent", emailAttempts: attempts, emailNextAt: null });
      } else if (res.reason !== "send_failed" || attempts >= MAX_EMAIL_ATTEMPTS) {
        await r.updateEmail(n.id, { emailStatus: res.reason === "send_failed" ? "failed" : "skipped", emailAttempts: attempts, emailNextAt: null });
      } else {
        const next = new Date(now.getTime() + BACKOFF_MIN[Math.min(attempts - 1, BACKOFF_MIN.length - 1)] * 60_000);
        await r.updateEmail(n.id, { emailStatus: "pending", emailAttempts: attempts, emailNextAt: next.toISOString() });
      }
    }
  } catch (err) {
    log.error({ err: (err as Error)?.message }, "notification outbox sweep failed");
  }
  return sent;
}
