import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { InstAnnouncementsView, InstReviewsView } from "./InstExtras";
import { stars } from "./api";

describe("Instituciones F6 (web)", () => {
  it("anuncios: público sin botón eliminar; portal con eliminar", () => {
    const rows = [{ id: "a1", title: "Jornada", body: "Sábado", createdAt: "2026-10-01", expiresAt: null }];
    assert.doesNotMatch(renderToStaticMarkup(<InstAnnouncementsView rows={rows} />), /Eliminar/);
    assert.match(renderToStaticMarkup(<InstAnnouncementsView rows={rows} onRemove={() => undefined} />), /Jornada.*Eliminar/);
    assert.equal(renderToStaticMarkup(<InstAnnouncementsView rows={[]} />), "");
  });
  it("reseñas de la institución separadas, promedio y estrellas", () => {
    const h = renderToStaticMarkup(<InstReviewsView r={{ count: 2, average: 4.5, reviews: [{ id: "r1", rating: 4, comment: "Limpio", createdAt: "x" }] }} />);
    assert.match(h, /Reseñas de la institución/); assert.match(h, /4\.5/); assert.match(h, /2 reseñas/); assert.match(h, /Limpio/);
    assert.match(renderToStaticMarkup(<InstReviewsView r={{ count: 0, average: null, reviews: [] }} />), /Aún no tiene reseñas/);
    assert.equal(stars(3), "★★★☆☆");
  });
});
