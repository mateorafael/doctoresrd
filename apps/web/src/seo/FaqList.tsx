/**
 * FAQ list on landing pages.
 */
import type { Faq } from "./content";

/** FAQ as native <details> (works without JS; mirrors the FAQPage JSON-LD). */
export function FaqList({ faqs, title = "Preguntas frecuentes" }: { faqs: Faq[]; title?: string }) {
  return (
    <section className="seo-section seo-faq" aria-labelledby="faq-title">
      <h2 id="faq-title">{title}</h2>
      {faqs.map((f) => (
        <details key={f.q} className="seo-faq__item">
          <summary>
            <h3>{f.q}</h3>
          </summary>
          <p>{f.a}</p>
        </details>
      ))}
    </section>
  );
}
