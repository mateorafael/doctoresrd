/**
 * Self-drawn patient avatar icon: black hair, medium skin tone. Inline SVG, so it looks the same on
 * every platform (person emoji render blond or light-haired on some fonts).
 */
export function PatientIcon({ size = 44 }: { size?: number }) {
  return (
    <svg className="patient-icon" width={size} height={size} viewBox="0 0 64 64" role="img" aria-hidden focusable="false">
      <path d="M8 64c0-14 10-22 24-22s24 8 24 22z" fill="#5f8c88" stroke="#111" strokeWidth="3" strokeLinejoin="round" />
      <rect x="27" y="34" width="10" height="10" rx="3" fill="#b07a55" stroke="#111" strokeWidth="3" />
      <ellipse cx="32" cy="24" rx="12.5" ry="14" fill="#c48f68" stroke="#111" strokeWidth="3" />
      <path d="M18.5 24c-2-12 6-19 14-19 9 0 15 7 13 19-1-6-4-9-8-10-5 3-12 3-16 2-1 2-2 5-3 8z" fill="#111" stroke="#111" strokeWidth="2" strokeLinejoin="round" />
      <circle cx="27" cy="26" r="1.6" fill="#111" />
      <circle cx="37" cy="26" r="1.6" fill="#111" />
      <path d="M28.5 32c2 1.6 5 1.6 7 0" fill="none" stroke="#111" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
