# Hosting and data location

DoctoresRD runs entirely on Cloudflare Workers (free plan) plus a serverless Postgres on Neon. Nothing in production is deployed from GitHub; deploys run from a checkout with `npm run cf:deploy[:demo] -w apps/api|apps/web` (see [ci.md](ci.md)). The previous hosts (InstaCloud, Vercel, Railway) are no longer used.

## Components

| Piece | Where it runs | Source of truth |
|---|---|---|
| Web (prod) | Worker `drd-web`: static assets plus a Worker that applies headers, redirects, rewrites and the SEO/sitemap endpoints | `apps/web/wrangler.jsonc`, `apps/web/worker/index.ts` |
| API (prod) | Worker `drd-api`: the Express app hosted in one SQLite-backed Durable Object (`ApiHost`); jobs run from an hourly Durable Object alarm | `apps/api/wrangler.jsonc`, `apps/api/worker/index.ts` |
| Demo | Workers `drd-web-demo` and `drd-api-demo` (demo.doctoresrd.com, demo-api.doctoresrd.com), with their own data | the `demo` env in both wrangler files |
| Primary database | Neon Postgres, reached from the API with the Neon serverless driver over WebSocket (port 443) through Prisma | `apps/api/src/db/prisma.ts`, `apps/api/worker/index.ts` |
| e-CF module (off by default, `DRD_ECF`) | Cloudflare D1 (`ECF_DB`: index, metadata, signed XML) and KV (`ECF_KV`: PDFs) | `apps/api/src/platformEcf/` |
| Backups | Encrypted files in a Google Drive folder, written by the API ([backups.md](backups.md)) | `apps/api/src/services/backup.ts` |
| Transactional email | Resend | `apps/api/src/services/mail.ts` |

Public URLs: https://www.doctoresrd.com (web), https://api.doctoresrd.com (API). Secrets are Worker secrets and never live in the repository.

## Where the data is

- The Worker and its Durable Object run on Cloudflare's network. No placement or location hint is set in `wrangler.jsonc`, so Cloudflare chooses where the Durable Object runs.
- The Neon database is in **AWS us-east-1 (N. Virginia, USA)**, read from the connection host name of the production and demo databases on 2026-12-14. The host name carries the region; no connection details are stored in this repository.
- Patient data is stored outside the Dominican Republic. This is an international transfer under Ley 172-13. The privacy policy, patient consent and provider terms (`apps/web/src/legal/texts.ts`, legal version 1.6, 14 December 2026) list the current providers: Cloudflare, Neon, Google (Drive backups, optional calendar) and Resend. Keep them in step with this page whenever a provider changes.
- The demo environment holds only synthetic data.
