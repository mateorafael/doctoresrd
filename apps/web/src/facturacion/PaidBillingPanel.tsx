/** Elige el panel de pago según la pasarela activa en la API (GET /billing/pricing → billingMode). HandyPay es la ruta vigente; AZUL queda latente. */
import { AzulBillingPanel } from "./AzulBilling";
import { HandypayBillingPanel } from "./HandypayBilling";
import { useSignupPricing } from "./SignupPlanStep";

/** Paid billing panel for the active provider. */
export function PaidBillingPanel({ owner, initialInterval, focus }: { owner: "doctor" | "institution"; initialInterval?: "monthly" | "annual"; focus?: boolean }) {
  const { billingMode } = useSignupPricing();
  if (billingMode === "handypay") return <HandypayBillingPanel base={owner === "doctor" ? "/billing/handypay" : "/instituciones/pagos/handypay"} initialInterval={initialInterval} focus={focus} />;
  if (billingMode === "azul") return <AzulBillingPanel base={owner === "doctor" ? "/billing/azul" : "/instituciones/pagos/azul"} initialInterval={initialInterval} focus={focus} />;
  return null;
}
