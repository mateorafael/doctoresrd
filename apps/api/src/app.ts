import cors from "cors";
import express, { type Express } from "express";
import path from "path";
import { getAllowedCorsOrigins } from "./config/origins";
import { adminRouter } from "./routes/admin";
import { authRouter } from "./routes/auth";
import { googleCalendarCallbackHandler } from "./routes/calendar";
import { bookingsRouter } from "./routes/bookings";
import { billingRouter, billingWebhookHandler } from "./routes/billing";
import { clientErrorsRouter } from "./routes/clientErrors";
import { doctorsRouter } from "./routes/doctors";
import { geocodeRouter } from "./routes/geocode";
import { reportsRouter } from "./routes/reports";
import { reviewsRouter } from "./routes/reviews";
import { specialtiesRouter } from "./routes/specialties";
import { getBillingMode } from "./services/billing";
import { getGeocodeService } from "./services/geocoding/service";
import { subscriptionLapseMiddleware } from "./services/subscriptionLifecycle";
import { getGoogleCalendarMode, getMissingGoogleEnv } from "./services/googleCalendar";
import { getMailMode, getMissingMailEnv } from "./services/mail";
import { errorHandler, errorShapeMiddleware, notFoundHandler } from "./observability/errors";
import { httpLogMiddleware } from "./observability/httpLogger";
import { REQUEST_ID_HEADER, requestContextMiddleware } from "./observability/requestContext";
import { getVersionInfo } from "./observability/version";
import { getDataBackend, persistenceMiddleware, readinessMiddleware } from "./data/persistence";
import { getMediaStore } from "./services/media";

/** Public /health body. Env var names only — never values. */
export function healthBody() {
  const version = getVersionInfo();
  return {
    // false only in database mode while the stores are not loaded yet
    ok: getDataBackend().ready,
    ...version,
    billingMode: getBillingMode(),
    stripeWebhookConfigured: Boolean(process.env.STRIPE_WEBHOOK_SECRET?.trim()),
    googleCalendar: getGoogleCalendarMode(),
    googleCalendarMissingEnv: getMissingGoogleEnv(),
    mail: getMailMode(),
    mailMissingEnv: getMissingMailEnv(),
    reportsToConfigured: Boolean(process.env.REPORTS_TO?.trim()),
    geocoder: getGeocodeService().providerName,
    persistence: persistenceHealth(),
  };
}

/** Non-secret persistence status for /health (database mode: last write, failures). */
function persistenceHealth() {
  const s = getDataBackend().stats() as Record<string, unknown>;
  if (s.mode === "memory") return { mode: "memory" };
  return {
    mode: s.mode,
    ready: s.ready,
    ...(s.initError ? { initError: s.initError } : {}),
    flushes: s.flushes,
    failures: s.failures,
    lastFlushAt: s.lastFlushAt,
    lastFlushMs: s.lastFlushMs,
  };
}

export function createApp(): Express {
  const allowedOrigins = getAllowedCorsOrigins();
  const app = express();
  app.disable("x-powered-by");

  // Observability first: request id + async context, access log, error shape.
  app.use(requestContextMiddleware);
  app.use(httpLogMiddleware);
  app.use(errorShapeMiddleware);
  // Database mode: mutating requests answer only after their changes are in Postgres.
  app.use(readinessMiddleware);
  app.use(persistenceMiddleware);

  app.use(
    cors({
      origin(origin, callback) {
        // Non-browser clients (curl, health checks) omit Origin.
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      // Let the browser read the request id (shown in error messages).
      exposedHeaders: [REQUEST_ID_HEADER],
    })
  );

  // Canceled subscriptions whose paid period ended lapse before any read (profile hidden).
  app.use(subscriptionLapseMiddleware);

  // Stripe webhook needs raw body for signature verification
  app.post("/billing/webhook", express.raw({ type: "application/json" }), (req, res, next) => {
    billingWebhookHandler(req, res).catch(next);
  });

  // Own small body parser (8 KB), so it goes before the global JSON parser.
  app.use("/client-errors", clientErrorsRouter);

  app.use(express.json({ limit: "8mb" }));
  app.use("/uploads", express.static(path.join(process.cwd(), "uploads")));
  // Uploaded photos/covers stored in Postgres (database mode). Ids are unique per upload.
  app.get("/media/:id", (req, res, next) => {
    getMediaStore()
      .get(req.params.id)
      .then((media) => {
        if (!media) {
          res.status(404).json({ error: "Imagen no encontrada", code: "NOT_FOUND" });
          return;
        }
        res.setHeader("Content-Type", media.mimeType);
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
        res.end(media.data);
      })
      .catch(next);
  });

  app.get("/health", (_req, res) => {
    res.json(healthBody());
  });

  app.use("/auth", authRouter);
  app.get("/auth/google/callback", (req, res, next) => {
    googleCalendarCallbackHandler(req, res).catch(next);
  });
  app.use("/doctors", doctorsRouter);
  app.use("/geocode", geocodeRouter);
  app.use("/bookings", bookingsRouter);
  app.use("/reviews", reviewsRouter);
  app.use("/reports", reportsRouter);
  app.use("/specialties", specialtiesRouter);
  app.use("/admin", adminRouter);
  app.use("/billing", billingRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
