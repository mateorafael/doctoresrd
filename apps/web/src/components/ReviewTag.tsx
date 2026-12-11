/**
 * Review tag chip.
 */
import type { CSSProperties } from "react";
import { canonicalTagKey, reviewTagColor } from "../utils/reviewTagColors";

/**
 * Item 23: the one review-tag pill used everywhere (profile aggregate chips, public reviews
 * list, doctor-area pending reviews, and the review form selector).
 *
 * - Each tag TYPE has its own color (see reviewTagColors), applied through CSS variables.
 * - Long labels wrap inside the pill (rounded rectangle), never overflow or clip; the
 *   optional count ("Recomendado · 6") is glued to the last word with no-break spaces.
 * - Selectable mode (pass `onToggle`): a real checkbox (visually hidden, still focusable)
 *   inside a label; unselected = neutral pill with the tag's colored dot + outline,
 *   selected = the tag's color with a check mark.
 */
type Props = {
  tagId: string;
  /** Already-translated label, e.g. t(tagLabelKey(tagId)). */
  label: string;
  /** Aggregate count shown as "label · N" (profile header). */
  count?: number;
  /** Element for display pills; use "li" inside a <ul>. Ignored when selectable. */
  as?: "span" | "li";
  /** Selectable (review form) when provided. */
  onToggle?: (selected: boolean) => void;
  selected?: boolean;
  disabled?: boolean;
  className?: string;
};

/** Chip component. */
export function ReviewTag({
  tagId,
  label,
  count,
  as = "span",
  onToggle,
  selected = false,
  disabled = false,
  className = "",
}: Props) {
  const swatch = reviewTagColor(tagId);
  const style = {
    "--tag-bg": swatch.bg,
    "--tag-fg": swatch.fg,
    "--tag-border": swatch.border,
  } as CSSProperties;
  const common = {
    "data-tag": canonicalTagKey(tagId),
    "data-color": swatch.name,
    style,
  };

  if (onToggle) {
    const cls = ["review-tag", "review-tag--selectable", selected ? "is-selected" : "", className]
      .filter(Boolean)
      .join(" ");
    return (
      <label className={cls} {...common}>
        <input
          type="checkbox"
          className="review-tag__input"
          checked={selected}
          disabled={disabled}
          onChange={(e) => onToggle(e.target.checked)}
        />
        <span className="review-tag__mark" aria-hidden="true">
          {selected ? (
            <svg viewBox="0 0 16 16" focusable="false">
              <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : null}
        </span>
        <span className="review-tag__text">{label}</span>
      </label>
    );
  }

  const Tag = as;
  const cls = ["review-tag", className].filter(Boolean).join(" ");
  return (
    <Tag className={cls} {...common}>
      <span className="review-tag__text">
        {label}
        {count != null ? (
          <span className="review-tag__count">
            {"\u00a0·\u00a0"}
            {count}
          </span>
        ) : null}
      </span>
    </Tag>
  );
}

/** A wrapping row of display pills (reviews list, pending reviews, profile header). */
export function ReviewTagList({
  tags,
  labelFor,
  ariaLabel,
  className = "",
}: {
  tags: { id: string; count?: number }[];
  labelFor: (tagId: string) => string;
  ariaLabel?: string;
  className?: string;
}) {
  if (!tags.length) return null;
  return (
    <ul className={["review-tag-list", className].filter(Boolean).join(" ")} aria-label={ariaLabel}>
      {tags.map((tag) => (
        <ReviewTag key={tag.id} as="li" tagId={tag.id} label={labelFor(tag.id)} count={tag.count} />
      ))}
    </ul>
  );
}
