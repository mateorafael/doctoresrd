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

## Run locally

API (default http://localhost:3001):

```bash
npm run dev:api
```

Web (default http://localhost:5173):

```bash
npm run dev:web
```

Health check: `GET http://localhost:3001/health` → `{ "ok": true }`

## Thin API stubs (Step 8)

All responses are **fake/in-memory JSON** matching the future data model. No real DB, Stripe, or S3 yet.

| Method | Path | Notes |
|--------|------|--------|
| GET | `/health` | `{ ok: true }` |
| POST | `/auth/doctor/register` | `{ email, password, name }` → fake doctor + token |
| POST | `/auth/doctor/login` | `{ email, password }` → fake token |
| POST | `/auth/admin/login` | stub admin token |
| GET | `/doctors` | query: `city`, `specialty`, `subspecialty`, `gender`, `minRating`, `lat`, `lng`, `radiusMiles` — boosted first |
| GET | `/doctors/:id` | full fake profile |
| POST | `/doctors/me/profile` | stub update (Bearer accepted, ignored) |
| POST | `/doctors/me/photo` | `{ photoUrl }` stub |
| GET | `/doctors/:id/locations` | practice locations |
| GET | `/doctors/:id/slots` | query: `locationId`, `from`, `to` |
| PUT | `/doctors/me/hours` | stub |
| GET | `/doctors/me/bookings` | fake list for stub doctor |
| POST | `/bookings` | guest book `{ doctorId, slotId, patientName, phone, email }` |
| POST | `/reviews` | `{ doctorId, stars, comment, patientDisplayName, bookingId? }` |
| GET | `/doctors/:id/reviews` | reviews for doctor |
| GET | `/specialties` | specialties + nested subspecialties |
| GET | `/admin/doctors` | list with `active` + `subscriptionStatus` |
| PATCH | `/admin/doctors/:id` | `{ active: boolean }` |

CORS allows the Vite origin (`FRONTEND_URL`, default `http://localhost:5173`).

## Build

```bash
npm run build
```

Or individually:

```bash
npm run build:api
npm run build:web
```
