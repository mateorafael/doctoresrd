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
  # The managed Postgres scales to zero: when the API wakes from suspend the DB can
  # take ~15-20 s to cold-start, longer than Prisma's connect timeout, so the first
  # attempt fails with P1001 (Oct 9 2026 outage: every wake crashed the container).
  # Retry only "can't reach database" (P1001/P1002); any other migration error
  # still fails the start immediately.
  attempt=1
  max_attempts="${MIGRATE_MAX_ATTEMPTS:-12}"
  while :; do
    # MIGRATE_DATABASE_URL: owner role for DDL; DATABASE_URL may be the DML-only drd_app role (docs/db-access.md).
    if out=$(DATABASE_URL="${MIGRATE_DATABASE_URL:-$DATABASE_URL}" "$PRISMA" migrate deploy --schema prisma/schema.prisma 2>&1); then
      echo "$out"
      break
    fi
    echo "$out"
    if [ "$attempt" -ge "$max_attempts" ] || ! echo "$out" | grep -qE 'P100[12]'; then
      echo "[start] prisma migrate deploy failed (attempt $attempt/$max_attempts)"
      exit 1
    fi
    echo "[start] database not reachable yet (attempt $attempt/$max_attempts); retrying in 5s"
    attempt=$((attempt + 1))
    sleep 5
  done
fi
cd /app
exec node apps/api/dist/index.js
