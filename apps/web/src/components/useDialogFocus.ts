/**
 * Keyboard behaviour for modal dialogs (aria-modal="true"): focus moves into the
 * dialog when it opens, Tab / Shift+Tab cycle inside it (they can't reach the page
 * behind), and focus goes back to whatever opened it when it closes.
 * QA P12-04 (Oct 9, 2026): the Report-a-problem dialog and the Terms gate let Tab
 * escape to the page underneath and left focus on <body> after closing.
 */
import { useEffect, type RefObject } from "react";

/** Elements that can take focus. */
export const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

/** Tabbable elements inside `root`, in DOM order (skips tabindex=-1 and aria-hidden parts such as honeypots). */
function focusableIn(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.tabIndex >= 0 && !el.closest('[aria-hidden="true"]')
  );
}

/**
 * Where Tab should go instead of the browser default, or null to let the browser
 * move focus normally (i.e. focus stays inside and isn't at an edge).
 */
export function trapTarget<T>(list: readonly T[], active: T | null, shift: boolean): T | null {
  if (list.length === 0) return null;
  const i = active == null ? -1 : list.indexOf(active);
  if (shift) return i <= 0 ? list[list.length - 1] : null;
  return i === -1 || i === list.length - 1 ? list[0] : null;
}

/** Traps focus inside a dialog and restores it on close. */
export function useDialogFocus(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const root = ref.current;
    if (root && !root.contains(document.activeElement)) {
      (focusableIn(root)[0] ?? root).focus();
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !ref.current) return;
      const target = trapTarget(focusableIn(ref.current), document.activeElement as HTMLElement | null, e.shiftKey);
      if (target) {
        e.preventDefault();
        target.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (previous && previous !== document.body && document.contains(previous)) previous.focus();
    };
  }, [ref]);
}
