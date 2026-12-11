/**
 * Contact page.
 */
import { Link } from "react-router-dom";
import { BUSINESS } from "../utils/business";
import { PAYMENT_POLICY_LINKS } from "../legal/pagos";
import { useSeo } from "../seo/useSeo";
import { contactMeta } from "../seo/content";

/** Contact page. */
export function ContactPage() {
  useSeo(contactMeta());
  const tel = BUSINESS.phone.replace(/\D/g, "");
  return (
    <article className="card legal-page" data-testid="contact-page">
      <h1>Contacto</h1>
      <p>DoctoresRD.com es operado por <strong>{BUSINESS.name}</strong>.</p>
      <ul>
        {BUSINESS.rnc ? <li>RNC: {BUSINESS.rnc}</li> : null}
        <li>Dirección: {BUSINESS.address}</li>
        <li>Teléfono: <a href={`tel:+1${tel}`}>{BUSINESS.phone}</a></li>
        <li>Correo: <a href={`mailto:${BUSINESS.email}`}>{BUSINESS.email}</a></li>
        <li>Privacidad y datos personales: <a href={`mailto:${BUSINESS.privacyEmail}`}>{BUSINESS.privacyEmail}</a></li>
      </ul>
      <h2>Pagos y facturación</h2>
      <p>Consulte los <Link to="/precios">precios</Link> y nuestras políticas:</p>
      <ul>
        {PAYMENT_POLICY_LINKS.map((l) => (
          <li key={l.path}><Link to={l.path}>{l.label}</Link></li>
        ))}
      </ul>
    </article>
  );
}
