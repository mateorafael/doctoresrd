/**
 * Verified-doctor seal.
 */
import { useEffect, useId, useRef, useState } from "react";

/**
 * Item 9: the exequátur verification check (seal) shown next to a verified doctor's photo.
 * Hovering, keyboard focus or tapping it shows a styled tooltip:
 * "Este usuario ha verificado su exequátur" / "This user has verified their exequátur".
 *
 * - Desktop: shows on hover (CSS, only where the device can really hover).
 * - Keyboard: shows on :focus-visible; Escape hides it until focus/hover leaves.
 * - Touch: a tap toggles it; tapping anywhere else closes it.
 * The native `title` stays as a fallback; the tooltip is linked via aria-describedby.
 *
 * Item 10: the check is a blue "verified" badge (blue fill, white inner ring, extra blue outer ring,
 * soft shadow) so it pops against the orange brand and the photo. Everything scales from one
 * `--seal-size` CSS variable, so `size="sm"` (or a custom `--seal-size`) keeps the same look smaller.
 */
export function VerifiedSeal({
  label,
  tooltip,
  size = "md",
  className = "",
}: {
  /** Short accessible name of the seal, e.g. "Exequátur verificado". */
  label: string;
  /** Tooltip text, e.g. "Este usuario ha verificado su exequátur". */
  tooltip: string;
  /** "md" (default) next to the large profile photo; "sm" for inline/list reuse. */
  size?: "md" | "sm";
  className?: string;
}) {
  const tooltipId = `verified-tip-${useId().replace(/:/g, "")}`;
  const rootRef = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const stateClass = dismissed ? " is-dismissed" : open ? " is-open" : "";

  return (
    <span
      ref={rootRef}
      className={`verified-seal${size === "sm" ? " verified-seal--sm" : ""}${stateClass} ${className}`.trim()}
      data-verified-seal
      onMouseLeave={() => setDismissed(false)}
    >
      <button
        type="button"
        className="exequatur-seal"
        aria-label={label}
        aria-describedby={tooltipId}
        aria-expanded={open}
        title={tooltip}
        onClick={() => {
          setDismissed(false);
          setOpen((v) => !v);
        }}
        onBlur={() => {
          setOpen(false);
          setDismissed(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setOpen(false);
            setDismissed(true);
          }
        }}
      >
        <svg className="exequatur-seal-check" viewBox="0 0 24 24" aria-hidden focusable="false">
          <path d="M5.5 12.5l4.25 4.25L18.5 8" />
        </svg>
      </button>
      <span role="tooltip" id={tooltipId} className="verified-tooltip">
        {tooltip}
      </span>
    </span>
  );
}
