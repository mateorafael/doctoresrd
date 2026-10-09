/**
 * Step 14 — Observability (web): error boundary fallback, API error parsing with
 * request ids, client error reporter, admin Registro list and health card.
 */
import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../i18n/context";
import { ApiError, parseApiErrorBody, withRequestId, type SystemHealth } from "../api/client";
import {
  ErrorBoundary,
  ErrorFallbackView,
  errorReportDescription,
  newErrorRef,
} from "./ErrorBoundary";
import { ReportProblemProvider } from "./ReportProblem";
import { AdminEventsList, filtersToParams, formatEventTime, markEventReadLocally, EMPTY_LOG_FILTERS } from "./AdminEventsPanel";
import { SystemHealthCard, formatUptime } from "./SystemHealthCard";
import {
  MAX_REPORTS_PER_PAGE,
  buildClientErrorReport,
  reportClientError,
  resetClientErrorReporterForTests,
  scrubText,
  setClientErrorTransport,
} from "../utils/clientErrors";
import type { AppEvent } from "../utils/events";

function render(el: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(I18nProvider, null, el))
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'");
}

describe("error boundary", () => {
  it("fallback shows 'Algo salió mal', reload, Reportar problema and the error code", () => {
    const html = render(
      createElement(
        ReportProblemProvider,
        null,
        createElement(ErrorFallbackView, { message: "x is undefined", errorRef: "c-abc12345", path: "/doctor", onReload: () => {} })
      )
    );
    assert.match(html, /Algo salió mal/);
    assert.match(html, /Recargar la página/);
    assert.match(html, /Reportar problema/);
    assert.match(html, /c-abc12345/);
    assert.match(html, /role="alert"/);
  });

  it("the boundary renders the fallback after an error and reports it once (client.error)", () => {
    const sent: string[] = [];
    resetClientErrorReporterForTests();
    setClientErrorTransport((_url, body) => sent.push(body));
    const b = new ErrorBoundary({ children: createElement("p", null, "ok"), path: "/doctors/doc-1" });
    b.state = { error: null, ref: "", ...ErrorBoundary.getDerivedStateFromError(new Error("boom")) } as typeof b.state;
    b.componentDidCatch(new Error("boom"), { componentStack: "\n    at DoctorProfilePage" } as never);
    const html = render(createElement(ReportProblemProvider, null, b.render()));
    assert.match(html, /Algo salió mal/);
    assert.match(html, new RegExp(b.state.ref));
    assert.equal(sent.length, 1);
    const report = JSON.parse(sent[0]);
    assert.equal(report.kind, "boundary");
    assert.equal(report.message, "boom");
    assert.equal(report.requestId, b.state.ref, "error code links the Registro entry");
    assert.match(newErrorRef(), /^c-[a-z0-9]{8}$/);
  });

  it("prefilled report text includes code, page and error", () => {
    const d = errorReportDescription({ ref: "c-1", message: "boom", path: "/doctor" });
    assert.match(d, /Código: c-1/);
    assert.match(d, /Página: \/doctor/);
    assert.match(d, /Error: boom/);
    assert.ok(d.length >= 10);
  });
});

describe("API errors carry the request id", () => {
  it("parses the new { error: { code, message, requestId } } shape", () => {
    const p = parseApiErrorBody(400, { error: { code: "MISSING_FIELDS", message: "Faltan datos", requestId: "abc123def456" }, code: "MISSING_FIELDS" });
    assert.deepEqual(p, { message: "Faltan datos", code: "MISSING_FIELDS", requestId: "abc123def456" });
  });

  it("still parses the old { error: 'text', code } shape and the header id", () => {
    const p = parseApiErrorBody(404, { error: "Doctor not found", code: "DOCTOR_NOT_FOUND" }, "hdr123456789");
    assert.deepEqual(p, { message: "Doctor not found", code: "DOCTOR_NOT_FOUND", requestId: "hdr123456789" });
  });

  it("5xx messages show the code (so Rafael can search it in Registro); 4xx don't", () => {
    const e5 = new ApiError(502, { error: { code: "STRIPE_ERROR", message: "No pudimos comunicarnos", requestId: "r5xx00000001" } });
    assert.equal(e5.message, "No pudimos comunicarnos (código: r5xx00000001)");
    assert.equal(e5.requestId, "r5xx00000001");
    assert.equal(e5.code, "STRIPE_ERROR");
    const e4 = new ApiError(409, { error: { code: "SLOT_ALREADY_BOOKED", message: "Elige otro horario", requestId: "r4xx00000001" } });
    assert.equal(e4.message, "Elige otro horario");
    assert.equal(withRequestId("ya incluye r1 código r1", 500, "r1"), "ya incluye r1 código r1");
  });
});

describe("client error reporter", () => {
  beforeEach(() => resetClientErrorReporterForTests());

  it("scrubs emails, phones and tokens; keeps only the path of URLs", () => {
    assert.equal(scrubText("fail for ana@example.com tel 809-555-1234"), "fail for [email] tel [num]");
    assert.match(scrubText("Bearer abc.def"), /Bearer \[REDACTED\]/);
    const r = buildClientErrorReport({ kind: "api", message: "x", page: "https://www.doctoresrd.com/doctor?token=1#a", apiPath: "/doctors/me?x=1", status: 500 });
    assert.equal(r.page, "/doctor");
    assert.equal(r.apiPath, "/doctors/me");
  });

  it("dedupes and caps reports per page load", () => {
    const sent: string[] = [];
    setClientErrorTransport((url, body) => {
      assert.match(url, /\/client-errors$/);
      sent.push(body);
    });
    assert.equal(reportClientError({ kind: "error", message: "same" }), true);
    assert.equal(reportClientError({ kind: "error", message: "same" }), false);
    for (let i = 0; i < 20; i++) reportClientError({ kind: "error", message: `m${i}` });
    assert.equal(sent.length, MAX_REPORTS_PER_PAGE);
  });
});

const EVENTS: AppEvent[] = [
  {
    id: "ev1",
    createdAt: "2026-09-25T13:05:09.000Z",
    level: "error",
    type: "mail.failed",
    summary: 'Falló el envío del correo "booking_cancelled"',
    doctorId: "doc-1",
    requestId: "a1b2c3d4e5f6",
    actorId: "doc-1",
    actorRole: "doctor",
    details: { tag: "booking_cancelled", httpStatus: 500 },
  },
  { id: "ev2", createdAt: "2026-09-25T12:00:00.000Z", level: "info", type: "booking.created", summary: "Nueva cita" },
];

describe("admin Registro", () => {
  it("rows show DR time, level badge, type label and summary; expanded rows show request id + copy", () => {
    const html = render(
      createElement(AdminEventsList, {
        events: EVENTS,
        doctorNames: { "doc-1": "Dra. María Fernández" },
        expanded: new Set(["ev1"]),
        onToggle: () => {},
        copiedId: null,
        onCopy: () => {},
      })
    );
    assert.match(html, /9:05:09/, "13:05Z is 9:05 a. m. in Santo Domingo");
    assert.match(html, /event-level--error/);
    assert.match(html, />Error</);
    assert.match(html, /Correo falló/);
    assert.match(html, /Nueva cita/);
    assert.match(html, /a1b2c3d4e5f6/);
    assert.match(html, /Copiar/);
    assert.match(html, /Dra\. María Fernández \(doc-1\)/);
    assert.match(html, /booking_cancelled/);
    assert.equal((html.match(/event-row__details/g) ?? []).length, 1, "only the expanded row shows details");
  });

  it("unread errors show a red dot; opening one clears it and lowers the badge by one", () => {
    const events: AppEvent[] = [
      { ...EVENTS[0], unread: true },
      { ...EVENTS[0], id: "ev3", unread: true },
      { ...EVENTS[1], unread: false },
    ];
    const props = { doctorNames: {}, expanded: new Set<string>(), onToggle: () => {}, copiedId: null, onCopy: () => {} };
    const html = render(createElement(AdminEventsList, { ...props, events }));
    assert.equal((html.match(/data-testid="event-unread-dot"/g) ?? []).length, 2);
    assert.match(html, /aria-label="Sin leer"/);

    const summary = {
      errorsLast24h: 2,
      unreadErrorsLast24h: 2,
      warningsLast24h: 0,
      lastErrorAt: null,
      storage: "database" as const,
      capacity: null,
      retentionDays: 90,
    };
    const first = markEventReadLocally(events, summary, "ev1");
    assert.equal(first.changed, true);
    assert.equal(first.summary?.unreadErrorsLast24h, 1);
    const html1 = render(createElement(AdminEventsList, { ...props, events: first.events }));
    assert.equal((html1.match(/data-testid="event-unread-dot"/g) ?? []).length, 1);

    // Re-opening a read row changes nothing.
    assert.equal(markEventReadLocally(first.events, first.summary, "ev1").changed, false);
    const second = markEventReadLocally(first.events, first.summary, "ev3");
    assert.equal(second.summary?.unreadErrorsLast24h, 0);
  });

  it("formats times in Dominican time regardless of the browser zone", () => {
    assert.match(formatEventTime("2026-09-25T03:00:00.000Z", "es"), /24 sept?.*2026.*11:00:00/);
  });

  it("filters → query params", () => {
    assert.deepEqual(filtersToParams({ ...EMPTY_LOG_FILTERS, level: "error", q: "  abc ", from: "2026-09-01" }, 2), {
      level: "error",
      type: undefined,
      doctorId: undefined,
      q: "abc",
      from: "2026-09-01",
      to: undefined,
      page: 2,
      pageSize: 50,
    });
  });

  it("Salud del sistema card shows version, uptime, mode, integrations and 24h errors", () => {
    const health: SystemHealth = {
      ok: true,
      version: "abc1234",
      commit: "abc1234fff",
      uptimeSeconds: 3 * 3600 + 12 * 60,
      dataMode: "fake",
      billingMode: "fake",
      googleCalendar: "not_configured",
      mail: "not_configured",
      mailMissingEnv: ["RESEND_API_KEY", "MAIL_FROM"],
      geocoder: "nominatim",
    };
    const html = render(
      createElement(SystemHealthCard, {
        health,
        summary: { errorsLast24h: 2, warningsLast24h: 1, lastErrorAt: null, storage: "memory", capacity: 5000, retentionDays: null },
        onSeeErrors: () => {},
      })
    );
    assert.match(html, /Salud del sistema/);
    assert.match(html, /abc1234/);
    assert.match(html, /3 h 12 min/);
    assert.match(html, /De prueba \(en memoria\)/);
    assert.match(html, /Modo de prueba: sin cobros reales/);
    assert.match(html, /No configurado: los correos no se envían \(RESEND_API_KEY, MAIL_FROM\)/);
    assert.match(html, /Nominatim/);
    assert.match(html, /health-dot--bad/);
    assert.match(html, /Ver en Registro/);
    assert.equal(formatUptime(90000, "es"), "1 d 1 h");
  });
});
