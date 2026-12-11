/**
 * DoctoresRD logo.
 */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

/** The brand name, as screen readers should read it (one word, never "Doctores R D"). */
export const BRAND_NAME = "DoctoresRD";

/**
 * "DoctoresRD" wordmark: "Doctores" in the text color, "RD" in brand blue (#2563eb; the
 * `wordmark--on-dark` variant uses the lighter #93c5fd for contrast on dark backgrounds).
 * The two coloured halves are aria-hidden and a single visually hidden "DoctoresRD" carries the
 * accessible text, so assistive tech never reads the split.
 */
export function Wordmark({ onDark = false }: { onDark?: boolean }) {
  return (
    <span className={`wordmark${onDark ? " wordmark--on-dark" : ""}`}>
      <span className="visually-hidden">{BRAND_NAME}</span>
      <span className="wordmark__text" aria-hidden="true">
        <span className="wordmark__doctores">Doctores</span>
        <span className="wordmark__rd">RD</span>
      </span>
    </span>
  );
}

type LogoProps = {
  /** When set the logo is a link (aria-label "DoctoresRD"); otherwise a plain span. */
  to?: string;
  /** Extra text after the wordmark, e.g. "· Administración de médicos" in the admin header. */
  suffix?: ReactNode;
  onDark?: boolean;
  className?: string;
};

/** Blue "+" square + wordmark. The single logo used by every header. */
export function Logo({ to, suffix, onDark, className }: LogoProps) {
  const cls = `logo${className ? ` ${className}` : ""}`;
  const content = (
    <>
      <span className="logo-mark" aria-hidden="true">
        +
      </span>
      <span className="logo-text">
        <Wordmark onDark={onDark} />
        {suffix ? <span className="logo-suffix"> {suffix}</span> : null}
      </span>
    </>
  );
  if (to) {
    return (
      <Link to={to} className={cls} aria-label={BRAND_NAME}>
        {content}
      </Link>
    );
  }
  return <span className={cls}>{content}</span>;
}
