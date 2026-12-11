/**
 * Address-to-coordinates lookup for doctor locations (logged-in, rate limited).
 */
import { Router } from "express";
import { requireDoctorAuth } from "../middleware/auth";
import { GeocodeProviderError } from "../services/geocoding/providers";
import { GeocodeBusyError, getGeocodeService } from "../services/geocoding/service";
import { SlidingWindowRateLimiter } from "../services/rateLimit";
import { recordEvent } from "../observability/events";

/**
 * GET /geocode?q=<address> — doctors only (consultorio editor). The browser
 * never talks to the geocoding provider directly: we add the identifying
 * User-Agent, the cache and the global 1 req/s throttle here.
 */
export const geocodeRouter = Router();

const GEOCODE_QUERY_MIN = 4;
const GEOCODE_QUERY_MAX = 200;
/** Lookups allowed per user per minute. */
export const GEOCODE_PER_USER_PER_MINUTE = 20;

/** Per-doctor limit (cache hits count too: it's about request volume). */
export const geocodeUserLimiter = new SlidingWindowRateLimiter(GEOCODE_PER_USER_PER_MINUTE, 60_000);

/** Geocodes an address. */
geocodeRouter.get("/", requireDoctorAuth, async (req, res) => {
  const userKey = req.auth!.sub;
  const q = typeof req.query.q === "string" ? req.query.q.replace(/\s+/g, " ").trim() : "";
  if (q.length < GEOCODE_QUERY_MIN || q.length > GEOCODE_QUERY_MAX) {
    res.status(400).json({
      error: `Escribe una dirección de ${GEOCODE_QUERY_MIN} a ${GEOCODE_QUERY_MAX} caracteres.`,
      code: "GEOCODE_QUERY_INVALID",
    });
    return;
  }

  if (geocodeUserLimiter.isLimited(userKey)) {
    res.setHeader("Retry-After", String(geocodeUserLimiter.retryAfterSeconds(userKey)));
    res.status(429).json({
      error: "Demasiadas búsquedas de direcciones seguidas. Espera un momento o coloca el pin en el mapa.",
      code: "GEOCODE_RATE_LIMITED",
    });
    return;
  }
  geocodeUserLimiter.record(userKey);

  const service = getGeocodeService();
  try {
    const { results, cached } = await service.geocode(q);
    res.json({ results, cached, provider: service.providerName });
  } catch (err) {
    if (err instanceof GeocodeBusyError) {
      res.setHeader("Retry-After", String(err.retryAfterSeconds));
      res.status(503).json({
        error: "El buscador de direcciones está ocupado. Intenta de nuevo o coloca el pin en el mapa.",
        code: "GEOCODE_BUSY",
      });
      return;
    }
    recordEvent({
      type: "geocode.failed",
      summary: `El buscador de direcciones (${service.providerName}) no respondió; el médico debe colocar el pin a mano`,
      doctorId: req.auth!.sub,
      details: {
        provider: service.providerName,
        message: err instanceof GeocodeProviderError ? err.message : (err as Error)?.message ?? String(err),
        queryLength: q.length,
      },
    });
    res.locals.eventRecorded = true;
    res.status(502).json({
      error: "No pudimos buscar la dirección ahora. Coloca el pin en el mapa manualmente.",
      code: "GEOCODE_UNAVAILABLE",
    });
  }
});
