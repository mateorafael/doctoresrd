/**
 * WhatsApp contact button.
 */
import { useI18n } from "../i18n/context";
import { whatsappLink } from "../utils/whatsapp";

/**
 * Public profile: "Escribir por WhatsApp" → https://wa.me/<digits>?text=… in a new tab.
 * Renders nothing unless the API sent a number (it only does when the doctor made it public).
 */
export function WhatsappButton({ number, doctorName }: { number?: string | null; doctorName: string }) {
  const { t } = useI18n();
  const href = whatsappLink(number, doctorName);
  if (!href) return null;
  return (
    <a
      className="btn whatsapp-cta"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={t("whatsappButtonAria").replace("{name}", doctorName)}
      data-testid="whatsapp-button"
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
        <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm5.8 14.2c-.2.7-1.4 1.3-1.9 1.3-.5.1-1.1.1-1.8-.1-.4-.1-1-.3-1.7-.6-3-1.3-5-4.3-5.1-4.5-.1-.2-1.2-1.6-1.2-3s.8-2.1 1-2.4c.3-.3.6-.3.8-.3h.6c.2 0 .4 0 .6.5l.8 2c.1.2.1.3 0 .5l-.3.5-.4.4c-.1.1-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.2 1 2.1 1.4 2.4 1.5.3.1.5.1.6-.1l.9-1.1c.2-.3.4-.2.6-.1l1.9.9c.3.1.5.2.5.3.1.1.1.6-.1 1.4Z" />
      </svg>
      {t("whatsappButton")}
    </a>
  );
}
