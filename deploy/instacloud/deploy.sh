#!/usr/bin/env bash
# Deploy the API to InstaCloud from a clean export of a git ref (default: HEAD).
#
#   deploy/instacloud/deploy.sh [ref]          # INSTA_GROUP defaults to "api"
#
# The Dockerfile is kept in deploy/instacloud/ (not the repo root) so Railway keeps
# its Nixpacks build; this script stages `git archive <ref>` in a temp dir, copies
# the Dockerfile and its .dockerignore to the root of that export, links the
# InstaCloud project (.insta/ from this checkout) and runs `insta deploy`.
# Uncommitted changes are NOT deployed.
set -euo pipefail

REF="${1:-HEAD}"
GROUP="${INSTA_GROUP:-api}"
INSTA="${INSTA_BIN:-insta}"
ROOT="$(git rev-parse --show-toplevel)"
SHA="$(git -C "$ROOT" rev-parse "$REF^{commit}")"

if [ ! -d "$ROOT/.insta" ]; then
  echo "No .insta/ link in $ROOT (run 'insta link' first)." >&2
  exit 1
fi

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

git -C "$ROOT" archive "$SHA" | tar -x -C "$STAGE"
cp "$STAGE/deploy/instacloud/Dockerfile" "$STAGE/Dockerfile"
cp "$STAGE/deploy/instacloud/Dockerfile.dockerignore" "$STAGE/.dockerignore"
cp -R "$ROOT/.insta" "$STAGE/.insta"

echo "Deploying ${SHA} to InstaCloud group '${GROUP}'..." >&2
cd "$STAGE"
"$INSTA" --agent deploy . --group "$GROUP"
echo "Deployed ${SHA}. Set GIT_COMMIT_SHA=${SHA} on the service so /health reports it." >&2
