/**
 * React hook for CSS media queries.
 */
import { useEffect, useState } from "react";

/** Phone layout breakpoint shared by JS (week grid day view) and CSS (`max-width: 640px`). */
export const PHONE_QUERY = "(max-width: 640px)";

/** Current match (false on the server). */
function matches(query: string): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia(query).matches;
}

/** Live `matchMedia` result (false during SSR/tests without a window). */
export function useMediaQuery(query: string): boolean {
  const [value, setValue] = useState(() => matches(query));
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia(query);
    const onChange = () => setValue(mql.matches);
    onChange();
    mql.addEventListener?.("change", onChange);
    return () => mql.removeEventListener?.("change", onChange);
  }, [query]);
  return value;
}
