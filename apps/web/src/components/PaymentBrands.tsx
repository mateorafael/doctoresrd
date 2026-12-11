/** Logos simples dibujados en SVG (sin hotlinking) + leyenda de la pasarela (HandyPay vigente; AZUL latente). */
function VisaLogo({ height = 22 }: { height?: number }) {
  return (
    <svg role="img" aria-label="Visa" height={height} viewBox="0 0 60 20" xmlns="http://www.w3.org/2000/svg">
      <rect width="60" height="20" rx="3" fill="#1a1f71" />
      <text x="30" y="15" textAnchor="middle" fontFamily="Arial, Helvetica, sans-serif" fontWeight="700" fontStyle="italic" fontSize="13" fill="#ffffff" letterSpacing="1">VISA</text>
    </svg>
  );
}

/** Mastercard logo. */
function MastercardLogo({ height = 22 }: { height?: number }) {
  return (
    <svg role="img" aria-label="Mastercard" height={height} viewBox="0 0 34 20" xmlns="http://www.w3.org/2000/svg">
      <rect width="34" height="20" rx="3" fill="#ffffff" stroke="#d0d4da" />
      <circle cx="13.5" cy="10" r="6.5" fill="#eb001b" />
      <circle cx="20.5" cy="10" r="6.5" fill="#f79e1b" />
      <path d="M17 4.5a6.5 6.5 0 0 1 0 11a6.5 6.5 0 0 1 0-11z" fill="#ff5f00" />
    </svg>
  );
}

/** Accepted card brands. */
export function PaymentBrands({ className = "", provider = "handypay", label }: { className?: string; provider?: "handypay" | "azul"; label?: string }) {
  return (
    <span className={`payment-brands ${className}`.trim()} data-testid="payment-brands">
      <VisaLogo />
      <MastercardLogo />
      <span className="payment-brands__azul">{label ?? (provider === "azul" ? "Pagos procesados por AZUL" : "Pagos procesados por HandyPay")}</span>
    </span>
  );
}
