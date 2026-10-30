# syntax=docker/dockerfile:1
# DoctoresRD API (apps/api) — container image for InstaCloud (or any Docker host).
# Build context: repo root.  docker build -f deploy/instacloud/Dockerfile -t doctoresrd-api .
# (BuildKit picks up deploy/instacloud/Dockerfile.dockerignore next to this file.)
# This file deliberately lives outside the repo root: Railway always builds with a
# root-level Dockerfile when it finds one (overriding builder = "NIXPACKS" in
# railway.toml), and Railway must keep its current Nixpacks build until cutover.
# Deploy to InstaCloud with deploy/instacloud/deploy.sh, which stages a clean
# export with this Dockerfile + .dockerignore copied to the root.
# Migrations run at container start (apps/api/docker-start.sh: `prisma migrate deploy`,
# then the server), so new code never runs against an old schema. SKIP_MIGRATIONS=1
# skips it. The seed is still a separate, manual step (specialties catalog only; demo doctors need SEED_DEMO=true and
# are refused in production): node apps/api/dist/scripts/seed.js
# Remove old demo rows: node apps/api/dist/scripts/removeDemoData.js [--apply]

ARG NODE_VERSION=20

# ---- build: install all deps, compile shared + api, generate Prisma client ----
FROM node:${NODE_VERSION}-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm ci -w @doctoresrd/shared -w @doctoresrd/api --include-workspace-root --no-audit --no-fund
COPY packages/shared packages/shared
COPY apps/api apps/api
# shared build + prisma generate + api tsc (same as the Railway build)
RUN npm run build:railway
# Record what this image was built from, so /health is truthful without a hand-set
# GIT_COMMIT_SHA (which goes stale):
#  - dist/BUILD_SOURCE_HASH: fingerprint of the API source (apps/api/source-hash.cjs);
#    compare with `node apps/api/source-hash.cjs` in any checkout.
#  - dist/BUILD_COMMIT: the git commit, only when the builder passes one as a build
#    arg (InstaCloud builds without .git and passes none today).
ARG GIT_COMMIT_SHA=
ARG SOURCE_COMMIT=
ARG GITHUB_SHA=
RUN node apps/api/source-hash.cjs > apps/api/dist/BUILD_SOURCE_HASH \
  && h="${GIT_COMMIT_SHA:-${SOURCE_COMMIT:-$GITHUB_SHA}}" \
  && if echo "$h" | grep -Eq "^[0-9a-f]{40}$"; then echo "$h" > apps/api/dist/BUILD_COMMIT; fi \
  && echo "[build] source $(cat apps/api/dist/BUILD_SOURCE_HASH) commit ${h:-unknown}"

# ---- runtime: production deps only + compiled output ----
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates tini \
  && rm -rf /var/lib/apt/lists/*
# pg_dump/pg_restore for the nightly encrypted backup (docs/backups.md). PGDG client 18
# dumps any server <= 18; the keyring ships with postgresql-common (no download).
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-common \
  && /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y \
  && apt-get install -y --no-install-recommends postgresql-client-18 \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3001 \
    TZ=America/Santo_Domingo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm ci -w @doctoresrd/shared -w @doctoresrd/api --include-workspace-root --omit=dev --no-audit --no-fund \
  && npm cache clean --force
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/apps/api/dist apps/api/dist
COPY apps/api/prisma apps/api/prisma
COPY apps/api/docker-start.sh apps/api/docker-start.sh
# Generate the Prisma client for this image's platform (prisma CLI is a prod dep).
RUN npm run db:generate -w @doctoresrd/api \
  && chmod 755 apps/api/docker-start.sh \
  && chown -R node:node /app
USER node
EXPOSE 3001
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/app/apps/api/docker-start.sh"]
