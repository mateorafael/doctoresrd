/**
 * Info, success or error message with optional retry.
 */
import type { ReactNode } from "react";

type Props = {
  kind: "loading" | "empty" | "error" | "success";
  children: ReactNode;
  onRetry?: () => void;
  retryLabel?: string;
};

/** Message component. */
export function StatusMessage({ kind, children, onRetry, retryLabel }: Props) {
  return (
    <div className={`status status-${kind}`} role={kind === "error" ? "alert" : "status"}>
      <p>{children}</p>
      {onRetry && (
        <button type="button" className="btn btn-secondary" onClick={onRetry}>
          {retryLabel ?? "Retry"}
        </button>
      )}
    </div>
  );
}
