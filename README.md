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

## Build

```bash
npm run build
```

Or individually:

```bash
npm run build:api
npm run build:web
```
