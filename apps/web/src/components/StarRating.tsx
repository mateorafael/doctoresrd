type Props = {
  value: number;
  max?: number;
  size?: "sm" | "md";
};

export function StarRating({ value, max = 5, size = "sm" }: Props) {
  const full = Math.round(value * 2) / 2;
  return (
    <span
      className={`stars stars-${size}`}
      aria-label={`${value.toFixed(1)} / ${max}`}
    >
      {Array.from({ length: max }, (_, i) => {
        const n = i + 1;
        const filled = full >= n;
        const half = !filled && full >= n - 0.5;
        return (
          <span key={n} className={filled ? "star on" : half ? "star half" : "star"}>
            ★
          </span>
        );
      })}
    </span>
  );
}
