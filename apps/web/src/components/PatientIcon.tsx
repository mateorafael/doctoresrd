/**
 * Self-drawn patient avatar icon: black hair, medium skin tone. Inline SVG, so it looks the same on
 * every platform (person emoji render blond or light-haired on some fonts).
 */
export function PatientIcon({ size = 44 }: { size?: number }) {
  return (
    <svg className="patient-icon" width={size} height={size} viewBox="0 0 64 64" role="img" aria-hidden focusable="false">
      <circle cx="32" cy="32" r="32" fill="#dbeafe" />
      <path d="M10 60c1-12 9-18 22-18s21 6 22 18a32 32 0 0 1-44 0z" fill="#2563eb" />
      <rect x="27" y="34" width="10" height="10" rx="4" fill="#b07a55" />
      <ellipse cx="32" cy="25" rx="11.5" ry="13" fill="#c48f68" />
      <path d="M19.5 25c-2.5-12 5-19 12.500-19 9 0 14.500 7 12.500 19-1-6-4-9-8-10-5 3-11 3-15 2-1 2-1.500 5-2 8z" fill="#111827" />
      <circle cx="27.500" cy="27" r="1.500" fill="#111827" />
      <circle cx="36.500" cy="27" r="1.500" fill="#111827" />
      <path d="M28.500 33c2 1.500 5 1.500 7 0" fill="none" stroke="#111827" strokeWidth="1.800" strokeLinecap="round" />
    </svg>
  );
}
