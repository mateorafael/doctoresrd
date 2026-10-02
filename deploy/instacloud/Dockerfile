# syntax=docker/dockerfile:1
# DoctoresRD API (apps/api) — container image for InstaCloud (or any Docker host).
# Build context: repo root.  docker build -f deploy/instacloud/Dockerfile -t doctoresrd-api .
# (BuildKit picks up deploy/instacloud/Dockerfile.dockerignore next to this file.)
# This file deliberately lives outside the repo root: Railway always builds with a
# root-level Dockerfile when it finds one (overriding builder = "NIXPACKS" in
# railway.toml), and Railway must keep its current Nixpacks build until cutover.
# Deploy to InstaCloud with deploy/instacloud/deploy.sh, which stages a clean
# export with this Dockerfile + .dockerignore copied to the root.
# Migrations are NOT run at startup; run them as a separate step, e.g.
#   npx prisma migrate deploy --schema apps/api/prisma/schema.prisma
# and (optionally) the seed: node apps/api/dist-seed/seed.js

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
# Compile the seed script so it can run in the container without tsx:
#   node apps/api/dist-seed/seed.js   (e.g. via `insta compute exec api -- ...`)
RUN cd apps/api && npx tsc prisma/seed.ts --outDir dist-seed --module commonjs --target ES2020 \
      --esModuleInterop --skipLibCheck --strict

# ---- runtime: production deps only + compiled output ----
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates tini \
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
COPY --from=build /app/apps/api/dist-seed apps/api/dist-seed
COPY apps/api/prisma apps/api/prisma
# Generate the Prisma client for this image's platform (prisma CLI is a prod dep).
RUN npm run db:generate -w @doctoresrd/api \
  && chown -R node:node /app
USER node
EXPOSE 3001
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "apps/api/dist/index.js"]
