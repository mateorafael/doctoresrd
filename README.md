# DoctoresRD.com

Doctor discovery and booking for the Dominican Republic (ZocDoc-style).

Private repository. Spanish primary UI with English toggle.

## Monorepo layout

- `apps/web` — React + Vite + TypeScript SPA
- `apps/api` — Node + Express + TypeScript API
- `packages/shared` — shared TypeScript types/utilities

## Prerequisites

- Node.js 18+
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

CORS allows the Vite origin (`FRONTEND_URL`, default `http://localhost:5173`).

## Thin API stubs (Step 8)

All responses are **fake/in-memory JSON** matching the data model while `USE_FAKE_DATA=true` (default). Prisma schema + migrations are in place; Stripe/S3 still stubbed.

| Method | Path | Notes |
|--------|------|--------|
| GET | `/health` | `{ ok: true }` |
| POST | `/auth/doctor/register` | `{ email, password, name }` → fake doctor + token |
| POST | `/auth/doctor/login` | `{ email, password }` → fake token |
| POST | `/auth/admin/login` | stub admin token |
| GET | `/doctors` | query: `city`, `specialty`, `subspecialty`, `gender`, `minRating`, `lat`, `lng`, `radiusMiles` — boost fairness sort |
| GET | `/doctors/:id` | full fake profile |
| POST | `/doctors/me/profile` | stub update (Bearer accepted, ignored) |
| POST | `/doctors/me/photo` | `{ photoUrl }` stub |
| GET | `/doctors/:id/locations` | practice locations |
| GET | `/doctors/:id/slots` | query: `locationId`, `from`, `to` — regenerates when empty |
| POST | `/doctors/me/slots/generate` | stub auth → doc-1; body `{ days?, locationId?, from?, to? }` |
| PUT | `/doctors/me/hours` | stub |
| GET | `/doctors/me/bookings` | fake list for stub doctor |
| POST | `/bookings` | guest book; clear errors (`SLOT_NOT_FOUND`, `SLOT_NOT_OPEN`, `SLOT_ALREADY_BOOKED`, `MISSING_PATIENT_FIELDS`) |
| POST | `/reviews` | `{ doctorId, stars, comment, patientDisplayName, bookingId? }` |
| GET | `/doctors/:id/reviews` | reviews for doctor |
| GET | `/specialties` | specialties + nested subspecialties |
| GET | `/admin/doctors` | list with `active` + `subscriptionStatus` |
| PATCH | `/admin/doctors/:id` | `{ active: boolean }` |

CORS allows the Vite origin (`FRONTEND_URL`, default `http://localhost:5173`).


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
npm run db:seed       # specialties + 2 fake doctors + admin (optional)
```

For iterative schema work against a disposable local DB:

```bash
npm run db:migrate:dev -w @doctoresrd/api
```

API stubs still return fake JSON while `USE_FAKE_DATA=true` (default). Step 10’s slot/booking/boost pipeline runs on the fake store with a `BookingStore` interface ready for Prisma later. Prisma client is available at `apps/api/src/db/prisma.ts`.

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
- Used by `GET /doctors`: **boosted first** (ascending `scheduleFullness`), then non-boosted by **rating desc** and **distance asc** (when `lat`/`lng` provided)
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
| `/` | Search (city, specialty/subspecialty, gender, min rating) + results with boosted badge |
| `/doctors/:id` | Doctor profile (photo, education, locations, Maps embed/link, hours, reviews + review form) |
| `/doctors/:id/book` | Guest booking: pick slot → name/phone/email → success or clear API error codes |
| `/doctor` | Doctor area stub: login, profile edit, my bookings, generate slots |

Loading / empty / error states are handled on each page. Maps use lat/lng (+ address query); optional `VITE_GOOGLE_MAPS_EMBED_KEY` for the official Embed API.

```bash
npm run build:web   # tsc + vite build
```

## Build

```bash
npm run build
```

Or individually:

```bash
npm run build:api
npm run build:web
```
