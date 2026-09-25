import "dotenv/config";
import { useFakeData } from "./db/prisma";
import cors from "cors";
import express from "express";
import path from "path";
import { getAllowedCorsOrigins } from "./config/origins";
import { adminRouter } from "./routes/admin";
import { authRouter } from "./routes/auth";
import { googleCalendarCallbackHandler } from "./routes/calendar";
import { bookingsRouter } from "./routes/bookings";
import {
  billingRouter,
  billingWebhookHandler,
} from "./routes/billing";
import { doctorsRouter } from "./routes/doctors";
import { geocodeRouter } from "./routes/geocode";
import { reportsRouter } from "./routes/reports";
import { reviewsRouter } from "./routes/reviews";
import { specialtiesRouter } from "./routes/specialties";
import { getBillingMode } from "./services/billing";
import { getGeocodeService } from "./services/geocoding/service";
import {
  lapseEndedSubscriptions,
  subscriptionLapseMiddleware,
} from "./services/subscriptionLifecycle";
import {
  getGoogleCalendarMode,
  getMissingGoogleEnv,
} from "./services/googleCalendar";
import { ensureAuthSeeded } from "./data/authStore";
import { getMailMode, getMissingMailEnv } from "./services/mail";

ensureAuthSeeded();

const PORT = Number(process.env.PORT) || 3001;
const allowedOrigins = getAllowedCorsOrigins();

const app = express();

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
  })
);

// Canceled subscriptions whose paid period ended lapse before any read (profile hidden).
app.use(subscriptionLapseMiddleware);

// Stripe webhook needs raw body for signature verification
app.post(
  "/billing/webhook",
  express.raw({ type: "application/json" }),
  (req, res) => {
    void billingWebhookHandler(req, res);
  }
);

app.use(express.json({ limit: "8mb" }));
app.use("/uploads", express.static(path.join(process.cwd(), "uploads")));

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    billingMode: getBillingMode(),
    // Names only — never values.
    googleCalendar: getGoogleCalendarMode(),
    googleCalendarMissingEnv: getMissingGoogleEnv(),
    mail: getMailMode(),
    mailMissingEnv: getMissingMailEnv(),
    reportsToConfigured: Boolean(process.env.REPORTS_TO?.trim()),
    geocoder: getGeocodeService().providerName,
  });
});

app.use("/auth", authRouter);
app.get("/auth/google/callback", (req, res) => {
  void googleCalendarCallbackHandler(req, res);
});
app.use("/doctors", doctorsRouter);
app.use("/geocode", geocodeRouter);
app.use("/bookings", bookingsRouter);
app.use("/reviews", reviewsRouter);
app.use("/reports", reportsRouter);
app.use("/specialties", specialtiesRouter);
app.use("/admin", adminRouter);
app.use("/billing", billingRouter);

// Also sweep periodically so lapses are logged even without traffic.
setInterval(() => {
  lapseEndedSubscriptions();
}, 60_000).unref();

app.listen(PORT, () => {
  console.log(`API listening on http://localhost:${PORT}`);
  console.log(`USE_FAKE_DATA=${useFakeData} (set false to use Postgres in later steps)`);
  console.log(`BILLING_MODE=${getBillingMode()} (fake when STRIPE_SECRET_KEY empty)`);
  console.log(`CORS allowed origins: ${allowedOrigins.join(", ")}`);
  const gcal = getGoogleCalendarMode();
  console.log(
    `GOOGLE_CALENDAR=${gcal}` +
      (gcal === "configured" ? "" : ` (missing: ${getMissingGoogleEnv().join(", ")})`)
  );
  console.log(`GEOCODER=${getGeocodeService().providerName}`);
  const mail = getMailMode();
  console.log(
    `MAIL=${mail}` +
      (mail === "configured" ? " (Resend)" : ` (missing: ${getMissingMailEnv().join(", ")}; emails are skipped)`)
  );
});
