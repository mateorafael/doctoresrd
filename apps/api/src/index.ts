import "dotenv/config";
import { useFakeData } from "./db/prisma";
import cors from "cors";
import express from "express";
import { adminRouter } from "./routes/admin";
import { authRouter } from "./routes/auth";
import { bookingsRouter } from "./routes/bookings";
import {
  billingRouter,
  billingWebhookHandler,
} from "./routes/billing";
import { doctorsRouter } from "./routes/doctors";
import { reviewsRouter } from "./routes/reviews";
import { specialtiesRouter } from "./routes/specialties";
import { getBillingMode } from "./services/billing";
import { ensureAuthSeeded } from "./data/authStore";

ensureAuthSeeded();

const PORT = Number(process.env.PORT) || 3001;
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5173";

const app = express();

app.use(
  cors({
    origin: FRONTEND_URL,
  })
);

// Stripe webhook needs raw body for signature verification
app.post(
  "/billing/webhook",
  express.raw({ type: "application/json" }),
  (req, res) => {
    void billingWebhookHandler(req, res);
  }
);

app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    billingMode: getBillingMode(),
  });
});

app.use("/auth", authRouter);
app.use("/doctors", doctorsRouter);
app.use("/bookings", bookingsRouter);
app.use("/reviews", reviewsRouter);
app.use("/specialties", specialtiesRouter);
app.use("/admin", adminRouter);
app.use("/billing", billingRouter);

app.listen(PORT, () => {
  console.log(`API listening on http://localhost:${PORT}`);
  console.log(`USE_FAKE_DATA=${useFakeData} (set false to use Postgres in later steps)`);
  console.log(`BILLING_MODE=${getBillingMode()} (fake when STRIPE_SECRET_KEY empty)`);
});
