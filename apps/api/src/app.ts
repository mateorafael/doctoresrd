/**
 * Express application factory for the DoctoresRD API.
 *
 * createApp() wires, in order: request ids and logging, security headers,
 * database readiness / persistence middleware (Durable Object + Postgres), CORS
 * (including the X-DRD-CSRF and X-DRD-Reauth headers), httpOnly-cookie sessions with
 * CSRF checks, per-IP rate limits, and then every feature router (auth, doctors,
 * patients, EMR records, bookings, billing, Auxiliares, Instituciones, Facturación…).
 * The same app runs on Node (local/dev) and inside the ApiHost Durable Object on
 * Cloudflare Workers (worker/index.ts).
 */
import { timingSafeEqual } from "crypto";
import { logger } from "./observability/logger";
import { authCookieMiddleware, logoutRouter } from "./middleware/authCookies";
import { referralsRouter } from "./routes/referrals";
import { termsRouter } from "./routes/terms";
import { patientBookingsRouter } from "./routes/patientBookings";
import { adminAccessLogRouter, patientAccessLogRouter } from "./routes/accessLogViews";
import cors from "cors";
import { isFreeMode } from "./services/freeMode";
import { isDemoMode } from "./config/demoMode";
import express, { type Express } from "express";
import helmet from "helmet";
import path from "path";
import { getAllowedCorsOrigins } from "./config/origins";
import { trustProxyHops } from "./config/security";
import { adminRouter } from "./routes/admin";
import { dependentsRouter } from "./routes/dependents";
import { adminUsersRouter } from "./routes/adminUsers";
import { passwordForgotRouter } from "./routes/passwordForgot";
import { authRouter } from "./routes/auth";
import { accountAuthRouter, facilitiesRouter, patientsRouter } from "./routes/accounts";
import { patientLookupRouter } from "./routes/patientLookup";
import { recordFilesRouter, recordsPatientRouter } from "./routes/records";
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
import { getMediaStore, isServableImageMime, setMediaSecurityHeaders } from "./services/media";
import { verifyMediaSignature } from "./services/mediaSigning";
import { rateLimitByIp } from "./services/rateLimit";
import { auxiliaresEnabled, billingEnabled, institucionesEnabled } from "./config/features";
import { mountInstituciones } from "./instituciones";
import { adminAzulRouter, azulReturnRouter, doctorAzulRouter } from "./azul/routes";
import { adminDgiiRouter, dgiiPublicRouter } from "./dgii/routes";
import { azulSuspensionMiddleware } from "./azul/suspension";
import { azulBillingEnabled } from "./azul/service";
import { handypayBillingEnabled } from "./services/billingProvider";
import { handypayWebhookConfigured } from "./handypay/config";
import { adminHandypayRouter, doctorHandypayRouter, handypayWebhookRouter } from "./handypay/routes";
import { adminPlatformEcfRouter, doctorEcfRouter, exportEcfRouter } from "./platformEcf/routes";
import { mountFacturacion } from "./facturacion";
import { staffPortalRouter } from "./auxiliares/staff/portal";
import { auxiliaresRouter } from "./auxiliares/routes";
import { requireAdminAuth } from "./middleware/auth";
import { adminSignersRouter } from "./auxiliares/signing/routes";
import { adminLifecycleRouter } from "./auxiliares/staff/lifecycle";

/** Per-IP ceiling across the whole API (abuse/scraping guard; normal use is far below). */
export const GLOBAL_REQUESTS_PER_IP_PER_MINUTE = 300;
/** JSON body cap for every route except the photo/cover uploads (base64, ≤5 MB image). */
export const JSON_BODY_LIMIT = "200kb";
/** Max JSON body for photo/document uploads (base64 images inflate ~33%). */
export const UPLOAD_BODY_LIMIT = "8mb";
/** EMR record entries: up to 5 files, 15 MB together, base64 (+33%) + text. */
export const RECORD_BODY_LIMIT = "21mb";

/** Public /health body. Env var names only — never values. */
export function healthBody() {
  const version = getVersionInfo();
  return {
    // false only in database mode while the stores are not loaded yet
    ok: getDataBackend().ready,
    ...version,
    billingMode: getBillingMode(),
    freeMode: isFreeMode(),
    ...(isDemoMode() ? { demoMode: true } : {}),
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

/** Builds a fully configured Express app (no listening socket; callers decide how to serve it). */
export function createApp(): Express {
  const allowedOrigins = getAllowedCorsOrigins();
  const app = express();
  app.disable("x-powered-by");
  // Behind InstaCloud's router (and Cloudflare): req.ip = the address the trusted
  // proxy saw, never a client-supplied X-Forwarded-For entry.
  app.set("trust proxy", trustProxyHops());

  // Security headers. JSON API: nothing may be framed or execute as a document.
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'none'"],
          formAction: ["'none'"],
        },
      },
      strictTransportSecurity: { maxAge: 31536000, includeSubDomains: true },
      referrerPolicy: { policy: "no-referrer" },
      crossOriginResourcePolicy: { policy: "same-site" },
      crossOriginOpenerPolicy: { policy: "same-origin" },
      xFrameOptions: { action: "deny" },
    })
  );

  // DEMO_MODE (demo.doctoresrd.com): never indexed, whatever the route.
  if (isDemoMode()) {
    app.use((_req, res, next) => {
      res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
      next();
    });
    app.get("/robots.txt", (_req, res) => {
      res.type("text/plain").send("User-agent: *\nDisallow: /\n");
    });
  }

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
      exposedHeaders: [REQUEST_ID_HEADER, "Content-Disposition"],
      methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"],
      // X-DRD-Reauth carries the short-lived re-authentication token (password re-prompt for
      // signing, approving and sensitive permission grants); without it every reauth call fails CORS.
      allowedHeaders: ["Content-Type", "Authorization", "X-Client-Fingerprint", "X-Request-Id", "X-DRD-CSRF", "X-DRD-Reauth"],
      credentials: true,
      maxAge: 600,
    })
  );

  // AZUL Payment Page vuelve al navegador (GET o POST desde pagos.azul.com.do): antes del CSRF.
  if (azulBillingEnabled()) app.use(azulReturnRouter());
  // HandyPay: webhook firmado sobre el cuerpo crudo, antes del CSRF y del parser JSON.
  if (handypayBillingEnabled() || handypayWebhookConfigured()) app.use(handypayWebhookRouter());

  // httpOnly cookie sessions + CSRF check + Bearer→cookie transition.
  app.use(authCookieMiddleware(allowedOrigins));

  const globalLimiter = rateLimitByIp({ limit: GLOBAL_REQUESTS_PER_IP_PER_MINUTE, windowMs: 60_000 });
  app.use((req, res, next) => (req.path === "/health" ? next() : globalLimiter(req, res, next)));

  // Canceled subscriptions whose paid period ended lapse before any read (profile hidden).
  app.use(subscriptionLapseMiddleware);

  // Stripe webhook needs raw body for signature verification
  app.post("/billing/webhook", express.raw({ type: "application/json" }), (req, res, next) => {
    billingWebhookHandler(req, res).catch(next);
  });

  // Own small body parser (8 KB), so it goes before the global JSON parser.
  app.use("/client-errors", clientErrorsRouter);

  // Only the photo/cover uploads may send big bodies; everything else ≤ 200 KB.
  app.use(
    ["/doctors/me/photo", "/doctors/me/cover", "/patients/me/photo", "/facilities/me/photo", "/patients/unclaimed", "/auxiliares/portal/activate/complete", "/auxiliares/portal/photo", ...(billingEnabled() ? ["/facturacion/tarifarios/importar"] : [])],
    express.json({ limit: UPLOAD_BODY_LIMIT })
  );
  app.use("/patients/:id/records", express.json({ limit: RECORD_BODY_LIMIT }));
  app.use("/referrals", express.json({ limit: "400kb" }));
  app.use(express.json({ limit: JSON_BODY_LIMIT }));
  app.use(azulSuspensionMiddleware);
  // Auxiliares (AUXILIARES_ENABLED, default off): not mounted at all when off.
  if (auxiliaresEnabled()) {
    app.use("/admin/auxiliares", requireAdminAuth, adminSignersRouter); // B4: signer verification
    app.use("/admin/auxiliares", requireAdminAuth, adminLifecycleRouter); // B5: retention + owner recovery
    app.use("/auxiliares/portal", staffPortalRouter); // staff (drd_staff cookie) — before the professional router
    app.use("/auxiliares", auxiliaresRouter);
  }
  // Facturación (BILLING_ENABLED, default off): not mounted at all when off.
  if (billingEnabled()) mountFacturacion(app);
  if (institucionesEnabled()) mountInstituciones(app);
  app.use(
    "/uploads",
    express.static(path.join(process.cwd(), "uploads"), {
      dotfiles: "deny",
      index: false,
      setHeaders: (res) => setMediaSecurityHeaders(res),
    })
  );
  // Uploaded photos/covers stored in Postgres (database mode). Ids are unique per upload.
  // Doctor / facility images are public; patient photos need a short-lived signed URL
  // (services/mediaSigning), handed out only in responses the viewer may already see.
  app.get("/media/:id", (req, res, next) => {
    getMediaStore()
      .get(req.params.id)
      .then((media) => {
        const isPrivate = media?.ownerType === "patient";
        const secondsLeft = isPrivate ? verifyMediaSignature(req.params.id, req.query.exp, req.query.sig) : 0;
        if (!media || !isServableImageMime(media.mimeType) || (isPrivate && !secondsLeft)) {
          res.setHeader("Cache-Control", "no-store");
          res.status(404).json({ error: "Imagen no encontrada", code: "NOT_FOUND" });
          return;
        }
        res.setHeader("Content-Type", media.mimeType);
        res.setHeader(
          "Cache-Control",
          isPrivate ? `private, max-age=${Math.min(secondsLeft, 3600)}` : "public, max-age=31536000, immutable"
        );
        setMediaSecurityHeaders(res);
        res.end(media.data);
      })
      .catch(next);
  });

  // Nightly backup trigger for an external cron (InstaCloud cron); see docs/backups.md.
  app.post("/internal/backup", (req, res, next) => {
    const want = process.env.BACKUP_TRIGGER_TOKEN ?? "";
    const got = (req.headers.authorization ?? "").replace(/^Bearer /, "");
    const a = Buffer.from(got), b = Buffer.from(want);
    if (want.length < 32 || a.length !== b.length || !timingSafeEqual(a, b)) return void res.status(404).end();
    void import("./services/backup")
      .then((m) => m.backupTick((o, msg) => logger.info(o, msg), req.query.force === "1"))
      .then((r) => res.json({ ok: true, ...r }))
      .catch((e) => (res.headersSent ? next(e) : res.status(500).json({ ok: false })));
  });

  // DoctoresRD's own e-CFs (platformEcf): Financial Expert read-only export (token), admin, doctor receipts.
  app.use("/ecf-export/v1", exportEcfRouter());
  app.use("/admin/platform-ecf", requireAdminAuth, adminPlatformEcfRouter());
  app.use("/doctors/me/ecf", doctorEcfRouter());

  /** Liveness/readiness probe used by uptime checks and the smoke test (never rate-limited). */
  app.get("/health", (_req, res) => {
    res.json(healthBody());
  });

  /** Feature routers. Order matters only where two routers share a prefix (more specific first). */
  app.use("/auth", logoutRouter);
  app.use("/auth", termsRouter);
  app.use("/auth", authRouter);
  // Self-service "Olvidé mi contraseña" (all account types).
  app.use("/auth", passwordForgotRouter);
  // EMR phase 1: patient / pharmacy / laboratory accounts + Buscar Paciente.
  app.use("/auth", accountAuthRouter);
  app.use("/patients", patientBookingsRouter);
  app.use("/patients", patientAccessLogRouter);
  app.use("/patients", dependentsRouter);
  app.use("/patients", patientLookupRouter);
  // EMR phase 2: expediente (record entries, medical bio, PDF, attachments).
  app.use("/patients", recordsPatientRouter);
  app.use("/records", recordFilesRouter);
  app.use("/patients", patientsRouter);
  app.use("/facilities", facilitiesRouter);
  app.use("/referrals", referralsRouter);
  app.get("/auth/google/callback", (req, res, next) => {
    googleCalendarCallbackHandler(req, res).catch(next);
  });
  app.use("/doctors", doctorsRouter);
  app.use("/geocode", geocodeRouter);
  app.use("/bookings", bookingsRouter);
  app.use("/reviews", reviewsRouter);
  app.use("/reports", reportsRouter);
  app.use("/specialties", specialtiesRouter);
  app.use("/admin", adminAccessLogRouter);
  app.use("/admin/users", adminUsersRouter);
  app.use("/admin", adminRouter);
  app.use("/admin/azul", requireAdminAuth, adminAzulRouter());
  app.use("/admin/handypay", requireAdminAuth, adminHandypayRouter());
  if (billingEnabled()) {
    app.use("/admin/dgii", requireAdminAuth, adminDgiiRouter());
    app.use("/dgii", dgiiPublicRouter());
  }
  if (azulBillingEnabled()) app.use("/billing/azul", doctorAzulRouter());
  if (handypayBillingEnabled()) app.use("/billing/handypay", doctorHandypayRouter());
  app.use("/billing", billingRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
