# DoctoresRD.com

[![CI](https://github.com/mateorafael/doctoresrd/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/mateorafael/doctoresrd/actions/workflows/ci.yml)
[![Smoke (producción)](https://github.com/mateorafael/doctoresrd/actions/workflows/smoke.yml/badge.svg)](https://github.com/mateorafael/doctoresrd/actions/workflows/smoke.yml)

Doctor discovery and booking for the Dominican Republic (ZocDoc-style).

Private repository. Spanish primary UI with English toggle.

## Tests & CI

See **[TESTING.md](TESTING.md)** (Spanish): what runs on every PR / push to `main`, how to read a failed check, and how to run everything locally (`npm test`, `npm run typecheck`, `npm run test:e2e`, `npm run check:mobile`, `npm run test:e2e:smoke`).

## Monorepo layout

- `apps/web` — React + Vite + TypeScript SPA
- `apps/api` — Node + Express + TypeScript API
- `packages/shared` — shared TypeScript types/utilities

## Prerequisites

- Node.js 20 (see `.nvmrc`; 18+ still works)
- npm 9+ (workspaces)

## Setup

1. Copy env templates (never commit secrets):

   ```bash
   cp .env.example apps/api/.env
   cp .env.example apps/web/.env
   ```

   Edit as needed. Web uses `VITE_*` vars; API uses `PORT`, `FRONTEND_URL`, etc.

2. Install dependencies from the repo root:

   ```bash
   npm install
   ```

## Run locally (web + API together)

From the repo root, use **two terminals** (or a process manager):

```bash
# Terminal 1 — API stub (default http://localhost:3001)
npm run dev:api

# Terminal 2 — Vite React app (default http://localhost:5173)
npm run dev:web
```

Open http://localhost:5173. The SPA calls the API via `VITE_API_URL` (default `http://localhost:3001`). Copy `.env.example` to `apps/web/.env` if you need to override it.

Health check: `GET http://localhost:3001/health` → `{ "ok": true }`

CORS allows origins from `FRONTEND_URL` plus optional `CORS_ORIGINS` (comma-separated; default `http://localhost:5173`).

## Thin API stubs (Step 8)

All responses are **fake/in-memory JSON** matching the data model while `USE_FAKE_DATA=true` (default). Prisma schema + migrations are in place; Stripe/S3 still stubbed.

| Method | Path | Notes |
|--------|------|--------|
| GET | `/health` | `{ ok: true }` |
| POST | `/auth/doctor/register` | `{ email, password, name }` → bcrypt hash + JWT |
| POST | `/auth/doctor/login` | `{ email, password }` → JWT (demo: `maria.fernandez@example.com` / `password123`) |
| POST | `/auth/admin/login` | `{ username, password }` → admin JWT (env `ADMIN_USERNAME` / `ADMIN_PASSWORD`) |
| GET | `/doctors` | query: `q`, `specialty`, `subspecialty`, `gender` (`female` or `male`; anything else → 400), `minRating`, `language`, `lat`, `lng`, `radiusMiles` (distance to the doctor's consultorios; no `lat`/`lng` → nationwide). No city filter (a legacy `city` param is ignored). Cards carry `locationLabel` from the nearest/primary consultorio — boost fairness sort |
| GET | `/doctors/:id` | full fake profile |
| POST | `/doctors/me/profile` | **Bearer JWT** — updates own profile (`gender`: `female`, `male` or `null`; anything else → 400) |
| POST | `/doctors/me/photo` | **Bearer JWT** — `{ photoUrl }` |
| GET | `/doctors/:id/locations` | practice locations |
| GET | `/doctors/:id/slots` | query: `locationId`, `from`, `to` — regenerates when empty |
| POST | `/doctors/me/slots/generate` | **Bearer JWT** — body `{ days?, locationId?, from?, to? }` (secondary; prefer week grid) |
| GET | `/doctors/me/slots` | **Bearer JWT** — query `locationId`, `from`, `to` |
| PUT | `/doctors/me/availability` | **Bearer JWT** — `{ locationId, weekStart: "YYYY-MM-DD" (Dominican Monday), enabledStarts[]: UTC ISO }` week grid sync (Mon 00:00 – next Mon 00:00, Dominican time) |
| GET/POST | `/doctors/me/locations` | **Bearer JWT** — list / create consultorios |
| PUT/DELETE | `/doctors/me/locations/:id` | **Bearer JWT** — update / delete consultorio |
| PUT | `/doctors/me/hours` | **Bearer JWT** |
| GET | `/doctors/me/bookings` | **Bearer JWT** — bookings for logged-in doctor: upcoming first (soonest first), then past / cancelled (most recent first) |
| GET | `/doctors/me/calendar` | **Bearer JWT** — `{ connected, email? }` (no tokens) |
| GET | `/doctors/me/calendar/connect` | **Bearer JWT** — `{ url }` Google OAuth (fake connect only in local demo mode; `503 GOOGLE_NOT_CONFIGURED` in prod without creds) |
| DELETE | `/doctors/me/calendar` | **Bearer JWT** — disconnect / revoke |
| GET | `/auth/google/callback` | OAuth redirect — exchanges code, saves refresh token server-side, redirects to `/doctor` |
| GET | `/billing/plans` | public — plan prices (RD$500/mes, RD$5,400/año), boost price/duration |
| POST | `/billing/subscribe` | **Bearer JWT** — `{ plan: "monthly"\|"yearly", exequaturNumber?, specialtyId? }` — fake activation or Stripe Checkout (subscription mode) |
| POST | `/billing/boost` | **Bearer JWT** — RD$500 / 3 days; fake credit or Stripe Checkout (payment mode); needs an active plan |
| POST | `/billing/verification` | **Bearer JWT** — resubmit exequátur verification (free, needs an active plan) |
| POST | `/billing/verify-exequatur` | **410** `VERIFICATION_INCLUDED_IN_PLAN` (old separate RD$500 fee, removed) |
| GET | `/billing/status` | **Bearer JWT** — plan / subscription / boost / verification flags |
| POST | `/billing/webhook` | Stripe webhook (raw body; signature when secret set) |
| POST | `/bookings` | guest book; clear errors (`SLOT_NOT_FOUND`, `SLOT_NOT_OPEN`, `SLOT_ALREADY_BOOKED`, `MISSING_PATIENT_FIELDS`) |
| POST | `/reviews` | `{ doctorId, stars, comment, patientDisplayName, bookingId? }` |
| GET | `/doctors/:id/reviews` | reviews for doctor |
| GET | `/specialties` | specialties + nested subspecialties |
| GET | `/admin/doctors` | **Admin JWT** — all doctors (pending verification first) |
| GET | `/admin/doctors/:id` | **Admin JWT** — doctor detail (incl. plan, plan status, renewal date, verification) |
| DELETE | `/admin/doctors/:id` | **Admin JWT** — delete a test doctor account (refuses seeded demo doctors `SEED_DOCTOR` and doctors with bookings `HAS_BOOKINGS`) |
| PATCH | `/admin/doctors/:id` | **Admin JWT** — `{ active?: boolean, email?: string }` (email unique) |
| POST | `/admin/doctors/:id/password-reset` | **Admin JWT** — fake mode returns `resetUrl` |
| GET | `/admin/verifications` | **Admin JWT** — `?status=pending` or `all` |
| PATCH | `/admin/verifications/:doctorId` | **Admin JWT** — `{ action: "approve" | "reject" }` |

CORS allows origins from `FRONTEND_URL` plus optional `CORS_ORIGINS` (comma-separated; default `http://localhost:5173`).


## Database (Postgres + Prisma) — Step 9

Schema lives in `apps/api/prisma/schema.prisma`. Initial SQL migration is committed under `apps/api/prisma/migrations/` so you can deploy without running `migrate dev` against production.

**`DATABASE_URL` is required for migrate/seed** (not needed to run the API stubs while `USE_FAKE_DATA=true`, the default).

### Local Postgres

```bash
# example with Docker
docker run --name doctoresrd-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=doctoresrd -p 5432:5432 -d postgres:16

cp .env.example apps/api/.env
# set DATABASE_URL=postgresql://postgres:postgres@localhost:5432/doctoresrd
```

### Neon (or any hosted Postgres)

Create a project, copy the connection string into `apps/api/.env` as `DATABASE_URL` (include `?sslmode=require` for Neon).

### Migrate & seed

From the repo root (with `DATABASE_URL` set in `apps/api/.env` or the environment):

```bash
npm install
npm run db:generate   # prisma generate
npm run db:migrate    # prisma migrate deploy — applies committed migrations
npm run db:seed       # specialties catalog only (SEED_DEMO=true adds the 7 demo doctors — never in production)
```

No admin row is seeded: admin login is `ADMIN_USERNAME` / `ADMIN_PASSWORD` (in database mode with
`NODE_ENV=production` there is no default password — the admin login stays disabled until it is set).
Old demo rows (demo doctors, `admin@doctoresrd.com`) can be removed with
`node apps/api/dist/scripts/removeDemoData.js` (dry run) / `--apply`.

For iterative schema work against a disposable local DB:

```bash
npm run db:migrate:dev -w @doctoresrd/api
```

### Data modes (Step 16)

| `USE_FAKE_DATA` | Source of truth | Starts with |
|---|---|---|
| `true` (default) | process memory | the demo data in `apps/api/src/data/fake.ts` (tests, local dev) |
| `false` | **Postgres** (Prisma) | whatever is in the database — no demo data |

In database mode (`apps/api/src/data/persistence/`) the API loads every table into its stores at startup
(it exits if the database is unreachable) and every POST/PUT/PATCH/DELETE answers **only after its changes
are committed** to Postgres in one transaction (`503 PERSISTENCE_FAILED` + reload from the DB if the write
fails). Doctors, accounts, profiles (education, links, exequátur, subspecialty), consultorios, hours,
slots, bookings, reviews (tags + moderation), schedule blocks, plans/boost, Stripe idempotency keys, payment
events, Google Calendar connections, password reset tokens, problem reports and the Registro all live in
Postgres. Photos/covers are stored as `bytea` in `media_assets` and served at `GET /media/:id`.
**Run a single API instance per database** (the stores are a per-process cache).

Local database mode: `DATABASE_URL=… npm run db:migrate && SEED_DEMO=true npm run db:seed`, then start the API
with `USE_FAKE_DATA=false`. Tests: `TEST_DATABASE_URL=… npm run test:db -w @doctoresrd/api` (restart test),
`E2E_DATABASE_URL=… npx playwright test` in `apps/e2e`.

## Slots, boost fairness & booking (Step 10)

Hard worker / pipeline still on the **fake data layer** (`USE_FAKE_DATA=true`), with clear service boundaries so Postgres can plug in later.

### Slot generation

- Service: `apps/api/src/services/slotGeneration.ts`
- Builds open slots from `WeeklyHours` + `AvailabilityException` (`block` / `special_hours`)
- Default slot length: **30 minutes** (`SLOT_LENGTH_MINUTES` env / constant)
- Default horizon: **14 days**
- Idempotent-ish: regenerating skips overlapping existing open/booked/blocked slots for the same location
- Wrapped once with `withRetry` (`apps/api/src/services/retry.ts`) — simple in-memory retry, not a queue

**Endpoints**

```bash
# Stub auth (Bearer ignored) → generates for doc-1
curl -X POST http://localhost:3001/doctors/me/slots/generate \
  -H 'Content-Type: application/json' \
  -d '{"days":14}'

# GET slots auto-regenerates when the window has no open slots
curl 'http://localhost:3001/doctors/doc-1/slots'
```

### Boost fairness

- Pure sort: `sortDoctorsByBoostFairness` in `apps/api/src/services/boostFairness.ts`
- Used by `GET /doctors`: **boosted first** (only while `boostExpiresAt > now`; ascending `scheduleFullness`), then non-boosted by **rating desc** and **distance asc** (when `lat`/`lng` provided)
- `scheduleFullness` refreshed from near-term slot store when slots exist

### Booking failure paths

`POST /bookings` via `createBooking` + `BookingStore` (`apps/api/src/services/bookingService.ts`):

| Code | HTTP | When |
|------|------|------|
| `MISSING_PATIENT_FIELDS` | 400 | Missing `slotId` / `patientName` / `phone` / `email` |
| `DOCTOR_NOT_FOUND` | 404 | Unknown doctor |
| `SLOT_NOT_FOUND` | 404 | Unknown slot (or wrong doctor) |
| `SLOT_NOT_OPEN` | 409 | Status is blocked (etc.) |
| `SLOT_ALREADY_BOOKED` | 409 | Status already booked |
| (success) | 201 | Marks slot `booked` + creates booking in fake store |

### Tests

```bash
npm test
```

Covers fairness sort, slot generation (incl. exceptions + idempotent overlap), booking conflicts, and retry helper (`node:test` via `tsx`).


## Frontend SPA (Step 11)

React + Vite + TypeScript app in `apps/web` with **react-router** and a simple ES/EN i18n toggle.

| Route | Screen |
|-------|--------|
| `/` | Search (name, specialty/subspecialty, gender, language, radius from your location to consultorios) + results with boosted badge |
| `/doctors/:id` | Doctor profile (photo, education, locations, Maps embed/link, hours, reviews + review form) |
| `/doctors/:id/book` | Guest booking: pick slot → name/phone/email → success or clear API error codes |
| `/doctor` | Doctor area: register/login (JWT), billing (subscribe/boost), Google Calendar connect, profile, bookings, generate slots |
| `/admin` | Admin: login (username/password via API env), urgent exequátur queue, all doctors, detail actions |

Loading / empty / error states are handled on each page. Maps use lat/lng (+ address query); optional `VITE_GOOGLE_MAPS_EMBED_KEY` for the official Embed API.

```bash
npm run build:web   # tsc + vite build
```



## Google Calendar (doctor connect)

Doctors can **Conectar Google Calendar** from the doctor portal. On successful patient booking, the API creates an event on the doctor's primary calendar (title + time + patient name/phone). If the doctor is not connected, booking still works.

### Setup (Google Cloud Console + Railway)

1. Create a project (or use an existing one) in [Google Cloud Console](https://console.cloud.google.com/).
2. Enable **Google Calendar API**.
3. Configure the **OAuth consent screen** (Google Auth Platform → Branding / Audience / Data access): User type **External**, app name, support email, authorized domain `doctoresrd.com`; add scopes `.../auth/calendar.events` and `.../auth/userinfo.email`.
   - While the app is in **Testing**, add every doctor's Gmail under **Test users** (others get `access_denied`), and Google expires refresh tokens after 7 days — **Publish app** (and complete Google verification for the sensitive `calendar.events` scope) for real use.
4. Create **OAuth client ID** → Application type **Web application**.
   - Authorized JavaScript origin: `https://www.doctoresrd.com`
5. Add **Authorized redirect URI** (must match env exactly):
   - Production: `https://api.doctoresrd.com/auth/google/callback`
   - Local: `http://localhost:3001/auth/google/callback`
6. Set on Railway (API): `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALENDAR_REDIRECT_URI`, then redeploy.
7. Verify: `curl https://api.doctoresrd.com/health` → `"googleCalendar":"configured"` (it lists missing var **names** otherwise).
8. Scopes requested: `https://www.googleapis.com/auth/calendar.events` and `userinfo.email`.

Refresh tokens are stored **server-only** (never returned to the SPA). With `USE_FAKE_DATA=true` they live in memory (reconnect after a restart); with `USE_FAKE_DATA=false` they are stored in `doctors.googleCalendarRefreshToken` (plaintext column for now — encrypt before cutover if required). The OAuth `state` is a signed, single-use, 10-minute JWT (survives restarts).

**Demo mode:** when Google credentials are missing, Connect simulates a connection only locally (`USE_FAKE_DATA=true` and not on Railway / `NODE_ENV=production`). On Railway it returns `503 GOOGLE_NOT_CONFIGURED` and the doctor portal shows a clear Spanish message. Override with `GOOGLE_CALENDAR_FAKE=true|false`.

Callback failures redirect to `/doctor?calendar=error&reason=…` (`access_denied`, `invalid_state`, `scope_denied`, `no_refresh_token`, `exchange_failed`, `not_configured`), each shown as a specific message.

## Doctor cancels a booking + patient email

In the doctor portal (**Mis reservas**), each upcoming booking has **Cancelar cita** → confirm panel with an optional message for the patient. `POST /doctors/me/bookings/:id/cancel` (`{ reason? }`, doctor JWT):

- Only the owning doctor can cancel (`403 FORBIDDEN` otherwise); past/completed → `409 BOOKING_NOT_CANCELLABLE`; twice → `409 ALREADY_CANCELLED`.
- The booking is kept with `status: "cancelled"`, `cancelledAt`, `cancellationReason`; the slot goes back to `open` (bookable again).
- If the booking created a Google Calendar event, it is deleted (skipped when not connected).
- The patient gets a Spanish email (doctor, date + 12h time in America/Santo_Domingo, location, doctor's message, link to rebook).
- Response: `{ booking, emailSent, emailError?: "not_configured" | "invalid_recipient" | "send_failed", calendar }`. The cancellation succeeds even when the email can't be sent; the portal tells the doctor to call the patient.

### Email (Resend)

`apps/api/src/services/mail.ts` sends via the [Resend](https://resend.com) HTTP API (no SDK). Used for cancellation emails and "Reportar problema"; reusable for password reset later.

1. Sign up at resend.com (free: 3,000 emails/month, 100/day).
2. **Domains → Add domain** → `doctoresrd.com` (region us-east-1). Add the DNS records Resend shows in **GoDaddy** (MX + TXT/SPF on `send`, DKIM TXT `resend._domainkey`; optional DMARC TXT `_dmarc`), then **Verify**. Until the domain is verified Resend only delivers to your own account email.
3. **API Keys → Create** (permission: Sending access).
4. Railway (API) env: `RESEND_API_KEY=re_...`, `MAIL_FROM=DoctoresRD <citas@doctoresrd.com>` (any address on the verified domain), optional `MAIL_REPLY_TO=...`. Redeploy.
5. Verify: `curl https://api.doctoresrd.com/health` → `"mail":"configured"` (otherwise `mailMissingEnv` lists missing var names).

Without these vars nothing crashes: the API logs `[mail] not configured …` (no recipient/body in logs) and returns `emailSent:false`.

## Report a problem ("Reportar problema")

A **⚑ Reportar problema** link sits in the site footer (every public page) and next to *Cerrar sesión* in the doctor area. It opens a dialog (bottom sheet on phones, 16px inputs): tipo (Error en la página, Problema con una cita, Pago, Perfil de un médico, Otro), descripción (10–2000 chars), optional contact email (prefilled for logged-in doctors). The page URL and user agent are captured automatically; the logged-in user id/role comes from the Bearer token on the server.

- `POST /reports` — public. 400 with a Spanish `error` + `code`/`field` on bad input; 429 after **5 reports per IP per hour** (`Retry-After`); a hidden `website` honeypot field makes the API answer 201 but store/email nothing. Success: `201 { ok, id, message: "Gracias, recibimos tu reporte." }`.
- Every report is stored (in-memory now; Prisma `ProblemReport` / `problem_reports` table for later), then emailed to `REPORTS_TO` (default `rafaelarturomateo@gmail.com`) via `services/mail.ts`, subject `[DoctoresRD] Reporte: <tipo>`, Reply-To = the reporter's email when given. Email failure never fails the submission.
- Admin → **Reportes** tab (`/admin?tab=reportes`): newest first, with a *Resuelto* toggle (`GET /admin/reports`, `PATCH /admin/reports/:id { resolved }`, admin token required). This is the fallback while email isn't configured.

## Consultorio location on a map (item 19)

Doctor Area → *Consultorios*: typing the address (+ optional *Ciudad o sector*) geocodes it ~800 ms after the doctor stops typing (or on blur). One place → the orange pin drops there; clearly different places → up to 5 matches to pick from; nothing found / lookup failed → a Spanish message asks to place the pin by hand. The Leaflet map (OpenStreetMap tiles) is lazy-loaded only in the doctor area: tap/click moves the pin, the pin is draggable, *Usar mi ubicación actual* moves it too, and a pin the doctor placed by hand is never moved automatically (new lookups only suggest). Lat/lng boxes live under *Ajustar coordenadas manualmente*. Saving without a pin still works (not in distance searches).

- `GET /geocode?q=<address>` — doctor token required. Up to 5 `{ label, lat, lng }` in the Dominican Republic (`countrycodes=do`, `accept-language=es`). In-memory cache (7 days; empty answers 1 hour), **global throttle of 1 upstream request/second** (Nominatim policy; queue > 8 s → 503 `GEOCODE_BUSY`), **20 requests/minute per doctor** (429 `GEOCODE_RATE_LIMITED`), provider failure → 502 `GEOCODE_UNAVAILABLE`. The browser never calls the provider directly.
- Provider is swappable in `apps/api/src/services/geocoding/providers.ts` (`GEOCODER=nominatim|google`). `/health` reports the active `geocoder`.

## Doctor blocks time ("Bloquear horario")

Doctor Area → *Horario de disponibilidad* → **Bloquear horario**: whole days (vacation, conference) or a range of hours, repeated on every day of a date range, for all consultorios or one, with an optional private note.

- `GET /doctors/me/blocks` — upcoming blocks, each with `bookingsInside` (bookings the doctor kept).
- `POST /doctors/me/blocks/preview` — validates and returns `conflicts` (upcoming confirmed bookings inside the block); saves nothing.
- `POST /doctors/me/blocks` `{ startDate, endDate, allDay, startTime?, endTime?, locationId?, note?, acknowledgeConflicts?, cancelBookingIds?, cancellationReason? }` — if bookings fall inside and `acknowledgeConflicts` is not `true`, responds `409 BLOCK_HAS_CONFLICTS` with the list. Bookings in `cancelBookingIds` go through the same cancel path as "Cancelar cita" (patient email when Resend is configured); the rest are kept.
- `DELETE /doctors/me/blocks/:id` — unblock; open slots in that time become bookable again.

Blocked time is hidden from `GET /doctors/:id/slots`, `POST /bookings` rejects it (`409 SLOT_BLOCKED`), and the week grid shows it striped and won't open cells inside it. Blocks use the same Dominican wall-clock hours as the week grid (see "Time zone" below). Prisma model `ScheduleBlock` (migration `20260925100000_schedule_blocks`).

## Time zone (Dominican Republic)

One convention everywhere (`packages/shared/src/drTime.ts`):

- **Stored / API instants are real UTC** ISO strings (slot and booking `start`/`end`, `createdAt`, …).
- **Everything people see or pick is Dominican wall-clock time** (`America/Santo_Domingo`, UTC-4 all year, no DST), whatever the browser's or server's own time zone: week-grid rows and days, weekly hours (`openTime`/`closeTime`), availability exceptions, block dates and hours, "Mis reservas", patient emails, Google Calendar events, admin.
- So a doctor marking **9:00 a. m.** on 2026-10-05 stores `2026-10-05T13:00:00.000Z`, and every view shows 9:00 a. m.

Helpers (use these, never `Date#getHours` / `setHours` / `toLocale*` without a zone): `toDrWallClock`, `fromDrWallClock`, `drWallClockToIso`, `drDateKey`, `drTodayKey`, `drWeekStartMonday`, `drDayStart`, `formatDrTime`, `formatDrDate`, `formatDrDateTime`. The web app imports them from source via `apps/web/src/utils/drTime.ts`. `npm test` also runs the time tests with `TZ=Asia/Tokyo` and `TZ=America/Los_Angeles` (`test:tz` in each app).

## Auth & billing (Step 12)

Doctors authenticate with **email + password**. Passwords are hashed with **bcrypt**; API issues a signed **JWT** (`Authorization: Bearer <token>`). All `/doctors/me/*` and `/billing/*` (except webhook) routes require a doctor token. Admin routes require an admin token.

Patients still **guest-book** (no patient accounts in v1).

### Dev credentials (fake store)

| Role | Identifier | Password |
|------|------------|----------|
| Doctor (seeded) | `maria.fernandez@example.com` (and other fake doctor emails) | `password123` |
| Doctor without a plan (inactive demo) | `andres.batista@example.com` (Dr. Andrés Batista, hidden from the public) | `password123` |
| Admin | username from `ADMIN_USERNAME` (default `admin`) | `ADMIN_PASSWORD` (default for v1/fake — see `.env.example`) |

Admin credentials are **never** embedded in the frontend. The SPA posts username/password to `POST /auth/admin/login`; the API compares against env vars only.

New doctors can `POST /auth/doctor/register` — they are added to the in-memory doctors list + credential store (Prisma `Doctor.passwordHash` later).

### Plan DoctoresRD (item 20) — one plan, verification included

One plan replaces the old RD$200/month subscription **and** the separate RD$500 exequátur fee:

| | Price | Stripe |
|---|---|---|
| Monthly (`monthly`) | **RD$500/mes** | recurring monthly, lookup_key `plan_monthly_dop_500` (DOP `unit_amount` 50000) |
| Yearly (`yearly`) | **RD$5,400/año** (10% off RD$6,000; = RD$450/mes) | recurring yearly, lookup_key `plan_yearly_dop_5400` (DOP `unit_amount` 540000) |
| Boost / Impulso | **RD$500 por 3 días · Pago único** (72 hours, then it expires) | one-time, lookup_key `boost_3d_dop_500` (DOP `unit_amount` 50000) |

Prices live in `packages/shared/src/index.ts` (`PLAN_AMOUNT_DOP`, `BOOST_AMOUNT_DOP`, `BOOST_DURATION_HOURS`) and are mirrored in `apps/web/src/utils/planPricing.ts`.

- **Verification included.** Paying the plan submits the exequátur verification request (number + specialty from the form, or the number already on the profile). It stays `pending` until an admin approves it in `/admin`; only then the verified seal and ranking boost appear (admin flow unchanged). A rejected / lapsed verification can be resubmitted for free with `POST /billing/verification` while the plan is active. Old verification records are kept as-is.
- **Onboarding.** After registering, the Doctor Area opens on the *Plan DoctoresRD* section with an "Inactivo: activa tu plan" banner, a monthly/yearly chooser and the exequátur fields.
- **Inactive until paid.** A doctor is public only while `subscriptionStatus` is `active` (including canceling at period end) or `past_due` within the grace period. Otherwise: hidden from `GET /doctors`, `GET /doctors/:id` (+ locations, reviews, slots) returns `404 PROFILE_INACTIVE` to the public (the SPA shows "Perfil no disponible"), and `POST /bookings` / `POST /reviews` return `404 PROFILE_INACTIVE`. The doctor (own token) and admins can still open the profile (`inactive: true`) and edit it.
- **Lapse.** Cancel at period end → `canceled` on the end date (60s sweep). `invoice.payment_failed` / `customer.subscription.updated` `past_due` → 7-day grace (`PLAN_PAYMENT_GRACE_DAYS`), then inactive; `unpaid` or `customer.subscription.deleted` → inactive at once; `invoice.paid` clears the grace.
- **No repeat payments.** `409 SUBSCRIPTION_ALREADY_ACTIVE` while the plan is active, `409 BOOST_ALREADY_ACTIVE` while a boost is running, `409 PLAN_REQUIRED` when buying a boost without an active plan. Switching monthly↔yearly in the app is not offered (a plan change made in the Stripe portal syncs from the price interval).
- **Auto-renew notice:** "Se renueva automáticamente cada mes/año hasta que lo canceles." (also on the Stripe Checkout submit button text).
- **Admin** sees each doctor's plan (Mensual/Anual + price), plan status, renewal date, public/inactive, and verification status.

### Fake billing (default — no Stripe keys)

When `STRIPE_SECRET_KEY` is empty (or `BILLING_MODE=fake`):

- `POST /billing/subscribe` `{ plan }` → sets `subscriptionStatus: "active"` immediately (renewal date = same day next month, or next year for `yearly`) and submits the exequátur verification (`pending`)
- `POST /billing/boost` → RD$500 for 3 days; sets `isBoosted: true` and `boostExpiresAt` to now+72h
- This is what production runs today (`billingMode: "fake"`), so the whole flow can be tried without real charges
- Each action appends an in-memory **PaymentEvent** (shape documented for Prisma `PaymentEvent`)

**No paying twice** (fake and Stripe). These return `409` before any charge or Checkout session:

| Code | When |
|------|------|
| `SUBSCRIPTION_ALREADY_ACTIVE` | `POST /billing/subscribe` while `subscriptionStatus === "active"` (body includes `subscriptionRenewsAt`) |
| `BOOST_ALREADY_ACTIVE` | `POST /billing/boost` while the boost hasn't expired (body includes `boostExpiresAt`) |
| `PLAN_REQUIRED` | `POST /billing/boost` without an active plan |
| `VERIFICATION_ALREADY_PENDING` | `POST /billing/verification` while the request is in review |
| `ALREADY_VERIFIED` | `POST /billing/verification` while verified (a lapsed `licenseVerifiedUntil` may resubmit) |

`400`: `INVALID_PLAN`, `MISSING_FIELDS` (no exequátur number on the form or the profile), `INVALID_SPECIALTY`. `GET /billing/status` also returns `plan`, `planAmountDop`, `subscriptionRenewsAt`, `paymentGraceUntil`, `publiclyVisible`, `verificationStatus` and `licenseVerifiedUntil` so the Doctor Area can hide the pay buttons.

**Cancel subscription** (doctor auth, only your own; a `doctorId` naming another doctor is `403`):

- `POST /billing/subscription/cancel` → cancels **at period end**: no more charges, `subscriptionStatus` stays `active` (profile stays public) until the end of the paid period. Stripe: `cancel_at_period_end: true`. Fake: the known renewal date, or same day next month.
- `POST /billing/subscription/reactivate` → undo before that date (renews normally again).
- `GET /billing/status` returns `subscriptionCancelAtPeriodEnd` and `subscriptionEndsAt` (and `subscriptionRenewsAt: null` while canceling).
- After the date the subscription **lapses** to `canceled` (applied before every request and by a 60s sweep), which hides the profile from search and the public profile. The subscribe button returns.
- `409`: `SUBSCRIPTION_NOT_ACTIVE` (nothing to cancel, or already lapsed: subscribe again), `SUBSCRIPTION_ALREADY_CANCELED`, `SUBSCRIPTION_NOT_CANCELED`, `NO_STRIPE_SUBSCRIPTION` (Stripe mode, no subscription on file).

No real charges. Safe to merge and demo offline.

### Stripe test mode

Set in `apps/api/.env`:

```bash
BILLING_MODE=stripe   # optional; auto when STRIPE_SECRET_KEY is set
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...   # for signature verification
# Optional — otherwise Prices are found by lookup_key, or created on first use:
STRIPE_PRICE_PLAN_MONTHLY=price_...   # RD$500 / month  (lookup_key plan_monthly_dop_500)
STRIPE_PRICE_PLAN_YEARLY=price_...    # RD$5,400 / year (lookup_key plan_yearly_dop_5400)
STRIPE_PRICE_BOOST_3D=price_...       # RD$500 one-time (lookup_key boost_3d_dop_500)
# STRIPE_AUTO_CREATE_PRICES=false     # never create Prices; 503 STRIPE_NOT_CONFIGURED if missing
JWT_SECRET=some-long-random-string
```

### Stripe live mode — what to set (item 20)

1. **Railway env (API):** `STRIPE_SECRET_KEY=sk_live_...`, `STRIPE_WEBHOOK_SECRET=whsec_...` (required in live mode: unsigned webhooks are rejected with 400 when it is set), `FRONTEND_URL=https://www.doctoresrd.com`. Remove `BILLING_MODE=fake` if set (or set `BILLING_MODE=stripe`).
2. **Prices** (currency DOP), either let the API create them on first checkout by lookup_key, or create them yourself in the Dashboard and set the env ids:
   - `STRIPE_PRICE_PLAN_MONTHLY` → RD$500.00, recurring every month, lookup_key `plan_monthly_dop_500`
   - `STRIPE_PRICE_PLAN_YEARLY` → RD$5,400.00, recurring every year, lookup_key `plan_yearly_dop_5400`
   - `STRIPE_PRICE_BOOST_3D` → RD$500.00, one-time, lookup_key `boost_3d_dop_500`
   The old `STRIPE_PRICE_MONTHLY` (RD$200) and `STRIPE_PRICE_BOOST` (RD$100) are **no longer read** — delete them.
3. **Webhook endpoint** `https://api.doctoresrd.com/billing/webhook` with events: `checkout.session.completed`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated`, `customer.subscription.deleted`.
4. Optional: enable the Customer Portal / Smart Retries for failed payments (the app gives a 7-day grace after `invoice.payment_failed`).

Then subscribe/boost return `{ mode: "stripe", checkoutUrl }` — the SPA redirects to Checkout.  
The plan uses Checkout in **subscription** mode (metadata `doctorId`, `plan`, exequátur fields; `subscription_data.metadata` `{ doctorId, plan }`), the boost uses **payment** mode. `POST /billing/webhook` on `checkout.session.completed` activates the plan + submits the verification, or credits the 72h boost; `invoice.paid` moves the renewal date forward and clears any grace; `invoice.payment_failed` sets `past_due` with a 7-day grace. If `STRIPE_WEBHOOK_SECRET` is unset, the webhook **loose-parses** JSON (local testing only).

`customer.subscription.updated` syncs status (`active`/`trialing` → active, `past_due` → past_due with grace, `unpaid` → past_due with no grace, `canceled` → canceled), the plan interval (month/year), `cancel_at_period_end` / `cancel_at` and the period end, so changes from the Stripe Dashboard or portal show up too. `customer.subscription.deleted` sets `canceled` (profile hidden). Events for a subscription that already ended, for a duplicate subscription, or older than the last applied one are ignored.

The webhook is idempotent: a redelivered event id, or the same checkout session under a new event id, is ignored (`webhook.duplicate_ignored` / `checkout.session.completed.duplicate_ignored`). Unpaid sessions are ignored. If two Checkout sessions were opened before either was paid and both complete, a second boost adds 72h after the current expiry, and a second subscription is logged as `checkout.session.completed.duplicate_subscription` for a manual refund (the original is kept).

### Verify auth + fake billing

```bash
# Register
curl -s -X POST http://localhost:3001/auth/doctor/register   -H 'Content-Type: application/json'   -d '{"email":"new.doc@example.com","password":"password123","name":"Dr New"}'

# Login (seeded doctor)
TOKEN=$(curl -s -X POST http://localhost:3001/auth/doctor/login   -H 'Content-Type: application/json'   -d '{"email":"maria.fernandez@example.com","password":"password123"}' | jq -r .token)

# Protected route
curl -s http://localhost:3001/doctors/me/bookings -H "Authorization: Bearer $TOKEN"

# Fake plan + boost (seeded demo doctors already have a plan → 409; use a newly registered doctor)
curl -s -X POST http://localhost:3001/billing/subscribe -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{"plan":"yearly","exequaturNumber":"12345","specialtyId":"spec-general"}'
curl -s -X POST http://localhost:3001/billing/boost -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{}'
```


## Observabilidad (Step 14)

When something "randomly" fails, there are two places to look — both free, nothing to configure.

### Where things are recorded

| Where | Who | What |
|-------|-----|------|
| **Admin → Registro** (`/admin?tab=registro`) | Rafael (admin) | Important events in plain Spanish: citas creadas/canceladas, pagos (inicio, éxito, fallo), webhooks de Stripe (recibidos/rechazados), cambios de suscripción, exequátur enviado, impulsos comprados/vencidos, correos (enviado / falló / no enviado porque el correo no está configurado), Google Calendar (ok/falló), buscador de direcciones falló, reportes de problema, inicios de sesión fallidos, acciones del admin, errores del servidor y errores del navegador. |
| **Railway → API service → Logs** | Developers | Every request as one JSON line (pino): `requestId`, `method`, `path` (no query string), `status`, `durationMs`, `userId` + `role`, `errorCode`; plus every Registro event and full stack traces for unexpected errors. Pretty (colored) lines locally in a terminal. |
| **Admin home → "Salud del sistema"** | Rafael | API version (git commit), uptime, data mode (prueba en memoria vs base de datos), status of Stripe, correo, Google Calendar and the address search (from `/health`), and errors in the last 24 h. The **Registro** tab shows a red badge with the number of errors in the last 24 h. |

Event types: `booking.created`, `booking.cancelled`, `payment.checkout_started`, `payment.succeeded`, `payment.failed`, `webhook.received`, `webhook.rejected`, `subscription.status_changed`, `verification.submitted`, `boost.purchased`, `boost.expired`, `mail.sent`, `mail.failed`, `mail.skipped_unconfigured`, `gcal.sync_ok`, `gcal.sync_failed`, `geocode.failed`, `report.created`, `auth.login_failed`, `admin.action`, `error.unhandled`, `client.error`. Levels: `info`, `warn` (aviso), `error`.

**Storage.** Today (`USE_FAKE_DATA=true`) the Registro is an in-memory ring buffer of the last 5,000 events — it is cleared when Railway restarts or deploys. The Prisma model `EventLog` (table `event_logs`, migration `20260925160000_event_log`, additive) is ready: with `USE_FAKE_DATA=false` (Step 16) events are written to Postgres through the same repository (memory stays as fallback if the DB is down) and events older than **90 days** are pruned daily. Railway logs keep their own retention.

### Tracing a request id

1. Every API response has an `X-Request-Id` header (a caller-supplied `X-Request-Id` is reused if it is safe; otherwise a 12-character id is generated). Every error body is:

   ```json
   { "error": { "code": "SLOT_ALREADY_BOOKED", "message": "Alguien acaba de reservar este horario. Elige otro horario.", "requestId": "3f9a0b1c2d4e" }, "code": "SLOT_ALREADY_BOOKED" }
   ```

   `message` is always Spanish and user-friendly. Unexpected errors return `500 INTERNAL_ERROR` with a generic Spanish message that includes the code; the full stack goes only to the logs and the Registro (`error.unhandled`).
2. The web app shows the code in server-error messages ("… (código: 3f9a0b1c2d4e)") and on the "Algo salió mal" screen ("Código del error: c-…").
3. **Rafael:** paste the code in **Registro → Buscar**; expand the row to see details and copy the code.
   **Developers:** search the code in Railway Logs (`requestId:"3f9a0b1c2d4e"`, or just the id) to get every log line of that request, or `GET /admin/events?q=<id>`.

`GET /admin/events` (admin token) — `level=error,warn`, `type=<exact>` or prefix like `payment.`, `doctorId`, `q` (text / request id), `from` / `to` (`YYYY-MM-DD`, Dominican calendar days), `page`, `pageSize` (≤ 200). `GET /admin/events/summary` — errors/warnings in the last 24 h.

### Browser errors

A React error boundary shows a friendly screen ("Algo salió mal", reload, **Reportar problema** prefilled with the error code and page). `window.onerror`, unhandled promise rejections, the error boundary, and API calls that fail with 5xx are posted to `POST /client-errors` (public, 8 KB max, 10 per IP per 10 min + 300 per hour overall, max 10 per page load) and recorded as `client.error`.

### What is redacted

- Never logged or stored: passwords, tokens/JWTs, `Authorization` headers, cookies, Stripe signatures and keys, password-reset links, card numbers (Luhn check), API keys.
- Emails are masked (`ma***@example.com`), phone numbers keep only the last 2 digits, URLs lose their query string and hash, long text is truncated.
- Patient names/emails/phones are not put in events (booking events carry ids and times only). Client error reports keep only the page path, a scrubbed message/stack, the browser user agent and a salted IP hash prefix.
- Failed logins record a masked username and a salted IP hash, at most 5 per IP per 15 minutes (then one "suppressed" note).

Env (all optional): `LOG_LEVEL` (`info` default; `debug` also logs `/health` checks), `LOG_PRETTY=1|0` (force pretty/JSON). Railway provides `RAILWAY_GIT_COMMIT_SHA` automatically (shown as the version). InstaCloud builds without `.git`, so there `/health.version` is `src-<12 hex>` (the start of `sourceHash`, the fingerprint of the API source baked into the image). Which commit is that? `node apps/api/source-hash.cjs --find $(curl -s https://api.doctoresrd.com/health | jq -r .sourceHash)` lists the matching commits on your checkout (newest first; commits that only touched web/docs share the hash).

## Mobile layout check

Phones (≤640px) get a menu button in the header, a 3-day view with a day strip in both week grids,
tables as cards, 16px inputs and ≥44px tap targets. To make sure no page scrolls sideways, run the
headless-Chrome check (uses `playwright-core` + a local Chrome/Chromium; set `CHROME_PATH` if needed):

```bash
BASE_URL=http://localhost:5173 API_URL=http://localhost:3001 npm run check:mobile -w @doctoresrd/web
# production (read-only; add BOOK=1 only locally, it creates a booking)
BASE_URL=https://www.doctoresrd.com API_URL=https://api.doctoresrd.com npm run check:mobile -w @doctoresrd/web
```

It loads every page (home, results, profile, booking, doctor login/signup, doctor area, report dialog,
admin tabs) at 360/375/390/414/768/1280px, logged in where needed, and fails when
`document.scrollWidth` exceeds the viewport. `AUDIT=1` also lists small tap targets, `SCREENSHOTS=dir`
saves a PNG per route and width, `UI_LANG=en` runs it in English.

## Build

```bash
npm run build
```

Or individually:

```bash
npm run build:api
npm run build:web
```


## Deployment (Step 13)

Production stack for **DoctoresRD.com**:

| Layer | Service | Notes |
|-------|---------|--------|
| Database | **Neon** (Postgres) | `DATABASE_URL` with `?sslmode=require` |
| API | **Railway** | Node service from monorepo root (`apps/api`) |
| Web SPA | **Vercel** | Vite build of `apps/web` |
| DNS | **GoDaddy** | Point domain / `www` at Vercel; optional API subdomain at Railway |

High-level flow: browser → Vercel (`doctoresrd.com`) → API on Railway (`api.…`) → Neon Postgres.

### 1. Neon (database)

1. Create a Neon project (region close to Railway).
2. Copy the connection string into Railway as `DATABASE_URL` (include `?sslmode=require`).
3. From a machine with that URL set (or Railway shell / one-off job):

   ```bash
   npm install
   npm run db:generate
   npm run db:migrate    # prisma migrate deploy
   npm run db:seed       # optional
   ```

### 2. Railway (API)

Repo has root `railway.toml` + `Procfile`. Connect the GitHub repo and deploy from the **monorepo root** (do not set Root Directory to `apps/api` alone — workspaces need the root `package-lock.json`).

**Build** (also in `railway.toml`):

```bash
npm install
npm run build -w @doctoresrd/shared
npm run db:generate -w @doctoresrd/api
npm run build -w @doctoresrd/api
```

**Start:** `node apps/api/dist/index.js` (equivalent: `npm run start:api`).

Health check: `GET /health`. Optional **Release Command**: `npm run db:migrate`.

### 3. Vercel (web)

1. Import the same GitHub repo.
2. **Root Directory:** `apps/web`
3. **Install Command:** `cd ../.. && npm install`
4. **Build Command:** `npm run build` (runs in `apps/web`; or `cd ../.. && npm run build:web`)
5. **Output Directory:** `dist`
6. `apps/web/vercel.json` rewrites all routes → `index.html` (SPA / react-router).

Set `VITE_API_URL` to the public Railway API origin (e.g. `https://api.doctoresrd.com`) before building — Vite inlines it at build time.

### 4. GoDaddy DNS

Typical records (exact values from Vercel / Railway dashboards):

| Type | Name | Value (examples) |
|------|------|------------------|
| A / CNAME | `@` / `www` | Vercel target for the SPA |
| CNAME | `api` | Railway public hostname |

After DNS propagates, set API `FRONTEND_URL` to the canonical SPA origin (e.g. `https://doctoresrd.com`) for Stripe redirects, and add extras via `CORS_ORIGINS` (e.g. `https://www.doctoresrd.com,https://web-lemon-three-49.vercel.app,http://localhost:5173`).

### Production environment variables

**No secrets in git.** Set these in Railway / Vercel / Neon dashboards only.

#### API (Railway)

| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | Yes (real DB) | Neon Postgres URL (`?sslmode=require`) |
| `JWT_SECRET` | Yes | Long random string (never use the `.env.example` default) |
| `ADMIN_USERNAME` | Recommended | Admin portal username (default `admin` if unset) |
| `ADMIN_PASSWORD` | Yes (prod) | Admin portal password — set a strong value on Railway (default only for local/v1 fake) |
| `FRONTEND_URL` | Yes | Primary SPA origin (Stripe redirects + CORS). Comma-list allowed; first entry is primary. |
| `CORS_ORIGINS` | No | Extra comma-separated CORS origins (www, Vercel preview, localhost) |
| `PORT` | No | Railway injects `PORT`; app already reads it |
| `NODE_ENV` | Recommended | `production` |
| `USE_FAKE_DATA` | Prod | `false` = Postgres is the source of truth (Step 16; needs `DATABASE_URL` + `prisma migrate deploy`) |
| `BILLING_MODE` | Optional | `fake` (default if no Stripe key) or `stripe` |
| `STRIPE_SECRET_KEY` | Stripe | Live/test secret key |
| `STRIPE_WEBHOOK_SECRET` | Stripe | Webhook signing secret |
| `STRIPE_PRICE_PLAN_MONTHLY` | Stripe (optional) | Price id, RD$500/month (else lookup_key `plan_monthly_dop_500`) |
| `STRIPE_PRICE_PLAN_YEARLY` | Stripe (optional) | Price id, RD$5,400/year (else lookup_key `plan_yearly_dop_5400`) |
| `STRIPE_PRICE_BOOST_3D` | Stripe (optional) | Price id, RD$500 one-time (else lookup_key `boost_3d_dop_500`) |
| `STRIPE_PRICE_PHARMACY_MONTHLY` | Stripe (optional) | Price id, pharmacy plan per location/month (else lookup_key `pharmacy_plan_monthly_dop_2000`) |
| `STRIPE_PRICE_LAB_MONTHLY` | Stripe (optional) | Price id, laboratory plan per location/month (else lookup_key `lab_plan_monthly_dop_<amount>`) |
| `PHARMACY_PLAN_MONTHLY_AMOUNT_DOP` | No | Pharmacy plan amount in DOP (default 2000) |
| `LAB_PLAN_MONTHLY_AMOUNT_DOP` | No | Laboratory plan amount in DOP (default = pharmacy price, 2000 — pending confirmation) |
| `JWT_PATIENT_TTL` / `JWT_FACILITY_TTL` | No | Token lifetimes for patient (default 3d) and pharmacy/lab (default 12h) sessions |
| `STRIPE_AUTO_CREATE_PRICES` | Stripe (optional) | `false` = never auto-create missing Prices |
| `SLOT_LENGTH_MINUTES` | Optional | Default `30` |
| `S3_*` | Optional | Photo storage when wired |
| `GOOGLE_CLIENT_ID` | Calendar | OAuth 2.0 client ID (Google Cloud Console) |
| `GOOGLE_CLIENT_SECRET` | Calendar | OAuth 2.0 client secret |
| `GOOGLE_CALENDAR_REDIRECT_URI` | Calendar | Exact callback URL, e.g. `https://api.doctoresrd.com/auth/google/callback` |
| `GOOGLE_CALENDAR_FAKE` | Optional | `true` forces simulated calendar connect (demos) when Google creds are missing; default only locally |
| `RESEND_API_KEY` | Email | Resend API key (`re_...`) for patient emails (cancellations) |
| `MAIL_FROM` | Email | Sender on a Resend-verified domain, e.g. `DoctoresRD <citas@doctoresrd.com>` |
| `MAIL_REPLY_TO` | Optional | Default Reply-To address |
| `REPORTS_TO` | Optional | Recipient for "Reportar problema" emails (default `rafaelarturomateo@gmail.com`) |
| `GEOCODER` | Optional | Consultorio address → map pin provider: `nominatim` (default, OpenStreetMap, no key) or `google` |
| `GOOGLE_MAPS_API_KEY` | Optional | Only for `GEOCODER=google` (Geocoding API); without it the API falls back to Nominatim |
| `GEOCODER_CONTACT_EMAIL` | Optional | Contact sent to Nominatim in the User-Agent/`email` param (default `REPORTS_TO` or `rafaelarturomateo@gmail.com`) |
| `LOG_LEVEL` | Optional | pino level: `info` (default), `debug`, `warn`… (Observabilidad) |
| `LOG_PRETTY` | Optional | `1` = colored lines, `0` = JSON; default JSON on Railway (not a TTY) |
| `RAILWAY_GIT_COMMIT_SHA` | Auto | Set by Railway; shown as the API version in `/health` and admin "Salud del sistema" |

#### Web (Vercel)

| Variable | Required | Description |
|----------|----------|-------------|
| `VITE_API_URL` | Yes | Public API base URL (no trailing slash), e.g. `https://api.doctoresrd.com` |
| `VITE_GOOGLE_MAPS_EMBED_KEY` | Optional | Maps Embed API key |

### Local Postgres (optional Docker Compose)

```bash
docker compose up -d
# DATABASE_URL=postgresql://postgres:postgres@localhost:5432/doctoresrd
```

See root `docker-compose.yml` (Postgres 16 only — not a full stack).
