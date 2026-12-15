# CI and GitHub Actions

Production does **not** deploy from GitHub. The API and web run on Cloudflare Workers
(`drd-api`, `drd-api-demo`, `drd-web`, `drd-web-demo`) on top of Neon Postgres and are deployed
with `npm run cf:deploy[:demo] -w apps/api|apps/web`. Hosting that used to be wired to GitHub
(Vercel deploy hook, Railway, InstaCloud, Docker) is gone, so no workflow may depend on it. See
[hosting-region.md](hosting-region.md) for the current setup.

## Workflows (`.github/workflows`)

| Workflow | Trigger | What it proves | Cost |
|---|---|---|---|
| `ci.yml` | every PR, push to `main` (docs/markdown-only changes skipped), manual | **checks**: ESLint, Prettier, build, typecheck, API + web unit tests (also in Tokyo / Los Angeles time zones), Prisma validate, all migrations from zero, no schema drift, seed. **e2e**: Playwright flows + mobile layout against a built web and the in-memory API. **e2e-db**: migrations, the least-privilege role `drd_app` (`deploy/db-roles.sql`, same as production), every `*Db` integration test and the Playwright flows on Postgres 16 | 3 parallel Linux jobs, ~10 min total; concurrency cancels superseded runs |
| `smoke.yml` | twice a day (cron), manual | read-only checks of https://www.doctoresrd.com and https://api.doctoresrd.com (never logs in or writes). A red run means production is actually down or degraded | ~2 min per run |

Removed on purpose:

* **`seo-refresh.yml`** (daily cron) POSTed a Vercel deploy hook that no longer exists (HTTP 404), so it failed every day.
  Specialty and city pages are prerendered at web build time and refresh on every web deploy; sitemap-doctores is dynamic
  (`/api/sitemap-doctores`). If a scheduled rebuild is wanted again it needs a Cloudflare API token as a repository secret.
* The `push` trigger of the smoke test, which waited up to 10 minutes for a Vercel status and Railway/InstaCloud
  `/health` hash that never arrive any more.
* Backups are **not** a GitHub workflow (they were removed with the Cloudflare move; see `docs/backups.md`).

## Removed hosting files

The files of the earlier hosts are gone: `Dockerfile`, `.dockerignore`, `Procfile`, `railway.toml`, `deploy/instacloud/`, `apps/api/docker-start.sh` and `.insta/`. Nothing in production or CI used them.
Still in the repository on purpose:

* `apps/web/vercel.json` and `apps/web/api/*`: the web Worker (`apps/web/worker/index.ts`) imports them for headers, redirects, rewrites and the sitemap/profile endpoints. The names are historical; they are not a Vercel deployment.
* `docker-compose.yml`: starts a local Postgres 16 for development only.
* `deploy/db-roles.sql`: creates the least-privilege role `drd_app` ([db-access.md](db-access.md)).
* `apps/api/source-hash.cjs`: source fingerprint used by `apps/api/src/observability/version.ts` and its test.

CI builds the API with `npm run build:server` (shared package, Prisma client, API).

## Run the same checks locally

```bash
npm run check          # lint + format + typecheck + API and web unit tests (~2 min)
```

`npm install` sets `core.hooksPath=.githooks`, so `git push` runs `npm run check` first (`--no-verify` only
for docs-only changes). Do **not** put `[skip ci]` on a PR that touches code or CI: that is how the e2e and DB
suites went stale before. Reserve it for documentation-only changes.

DB integration tests locally need a Postgres 16 and the same role setup CI uses:

```bash
psql "$OWNER_URL" -c "CREATE DATABASE drd_persist"
(cd apps/api && DATABASE_URL="$OWNER_URL/drd_persist" npx prisma migrate deploy)
psql "$OWNER_URL/drd_persist" -v app_password=ci_app -f deploy/db-roles.sql
(cd apps/api && DATABASE_URL=postgresql://drd_app:ci_app@localhost:5432/drd_persist \
  TEST_DATABASE_URL=postgresql://drd_app:ci_app@localhost:5432/drd_persist \
  TEST_ADMIN_DATABASE_URL="$OWNER_URL/drd_persist" npm run test:db)
```

## Rules that keep the suites green

* CI and local dev use Node 22 (`.nvmrc`): the e-CF test bindings use `node:sqlite`, which Node 20 does not have.
* Public listing needs an admin-approved exequátur, so e2e global setup (`apps/e2e/support/global-setup.ts`) approves the demo
  doctors through the admin API, and `writePhase` in `persistenceFlow.ts` approves its doctor the same way.
* Patient photos are private signed URLs (`?exp=&sig=`): keep the query string when fetching them in tests.
* `test:db` runs with `--test-concurrency=1`: the files share one database and the fiscal workers of one test app
  would otherwise grab documents created by another.
* Use `LEGAL_VERSION` from `@doctoresrd/shared` instead of hard-coding the privacy version in tests.
* Sign-up checkboxes are found with `getByTestId("terms-checkbox").getByRole("checkbox")`, not by their wording.
* Labs no longer add free-form results; they process doctor orders (Oct 30, 2026).

## Billing

Keep Actions inside the free tier: public repos are free; if a repository is made private again, the macOS (10x) and
Windows (2x) jobs of other repos burn minutes fast. Never raise a spending limit.
