#!/bin/sh
# Container start (Dockerfile CMD): apply pending Prisma migrations, then start the API.
# Running the migrations here means a deploy can never serve new code against an
# old schema (the Oct 9 outage: the code was live ~4 min before `migrate deploy`).
# `prisma migrate deploy` only applies committed migrations, is a no-op when the DB
# is up to date and takes a Postgres advisory lock, so a restart or a second machine
# can't apply the same migration twice. If a migration fails the container exits
# non-zero, the new machine never becomes healthy and the platform keeps the old one.
# SKIP_MIGRATIONS=1 skips the step (emergency only); no DATABASE_URL (in-memory
# fake data) skips it too.
set -e
cd /app/apps/api
if [ "${SKIP_MIGRATIONS:-}" = "1" ]; then
  echo "[start] SKIP_MIGRATIONS=1: not running prisma migrate deploy"
elif [ -z "${DATABASE_URL:-}" ] || [ "${USE_FAKE_DATA:-}" = "true" ]; then
  echo "[start] no database configured: skipping migrations"
else
  echo "[start] prisma migrate deploy"
  PRISMA=./node_modules/.bin/prisma
  [ -x "$PRISMA" ] || PRISMA=/app/node_modules/.bin/prisma
  "$PRISMA" migrate deploy --schema prisma/schema.prisma
fi
cd /app
exec node apps/api/dist/index.js
