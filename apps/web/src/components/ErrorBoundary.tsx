/**
 * Catches render errors, reports them and shows a friendly message.
 */
import { Component, type ErrorInfo, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { useI18n } from "../i18n/context";
import { reportClientError } from "../utils/clientErrors";
import { useReportProblem } from "./ReportProblem";

/** Short reference shown to the user and searchable in /admin → Registro. */
export function newErrorRef(): string {
  const rand = Math.random().toString(36).slice(2, 10).padEnd(8, "0");
  return `c-${rand}`;
}

/** Prefilled "Reportar problema" text for the error screen. */
export function errorReportDescription(opts: { ref: string; message: string; path: string }): string {
  return [
    'La página mostró "Algo salió mal".',
    `Código: ${opts.ref}`,
    `Página: ${opts.path}`,
    `Error: ${opts.message.slice(0, 300)}`,
    "",
    "Qué estaba haciendo: ",
  ].join("\n");
}

type ErrorFallbackProps = {
  message: string;
  errorRef: string;
  path: string;
  onReload: () => void;
};

/** Friendly Spanish (or English) fallback — pure view, rendered in tests. */
export function ErrorFallbackView({ message, errorRef, path, onReload }: ErrorFallbackProps) {
  const { t } = useI18n();
  const report = useReportProblem();
  return (
    <div className="page error-fallback" role="alert">
      <div className="card error-fallback__card">
        <h1>{t("errorBoundaryTitle")}</h1>
        <p>{t("errorBoundaryBody")}</p>
        <div className="error-fallback__actions">
          <button type="button" className="btn btn-primary" onClick={onReload}>
            {t("errorBoundaryReload")}
          </button>
          {report && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() =>
                report.openReportProblem({
                  type: "page_error",
                  description: errorReportDescription({ ref: errorRef, message, path }),
                })
              }
            >
              {t("reportProblem")}
            </button>
          )}
          <a className="btn btn-secondary" href="/">
            {t("errorBoundaryHome")}
          </a>
        </div>
        <p className="muted small error-fallback__ref">
          {t("errorBoundaryRef")}: <code>{errorRef}</code>
        </p>
      </div>
    </div>
  );
}

type BoundaryProps = { children: ReactNode; path?: string };
type BoundaryState = { error: Error | null; ref: string };

/** Catches render errors below it, reports them (client.error) and shows the fallback. */
export class ErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null, ref: "" };

  static getDerivedStateFromError(error: Error): Partial<BoundaryState> {
    return { error, ref: newErrorRef() };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    reportClientError({
      kind: "boundary",
      message: error?.message || String(error),
      stack: [error?.stack, info?.componentStack].filter(Boolean).join("\n").slice(0, 2000),
      requestId: this.state.ref || undefined,
    });
  }

  render() {
    if (this.state.error) {
      return (
        <ErrorFallbackView
          message={this.state.error.message || String(this.state.error)}
          errorRef={this.state.ref}
          path={this.props.path ?? (typeof window !== "undefined" ? window.location.pathname : "/")}
          onReload={() => window.location.reload()}
        />
      );
    }
    return this.props.children;
  }
}

/** Boundary that resets when the route changes (inside the router). */
export function RouteErrorBoundary({ children }: { children: ReactNode }) {
  const location = useLocation();
  return (
    <ErrorBoundary key={location.pathname} path={location.pathname}>
      {children}
    </ErrorBoundary>
  );
}
