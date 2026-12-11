/**
 * Renders modals into document.body.
 */
import type { ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Renders modals / side panels on document.body so no ancestor stacking context
 * (transforms, isolation) can push them under the sticky header.
 */
export function ModalPortal({ children }: { children: ReactNode }) {
  if (typeof document === "undefined") return <>{children}</>;
  return createPortal(children, document.body);
}
