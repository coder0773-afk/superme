#!/usr/bin/env bash
# Release (or roll back to) one build of Super Me on this server.
#   sudo /opt/superme/update.sh <40-character commit SHA>
#
# 1. records the running tag in .env.previous (for rollback), sets IMAGE_TAG in .env;
# 2. pulls the api and web images for that SHA (if not already on the server);
# 3. runs database migrations (forward-only and compatible with the previous release, infra/README.md);
# 4. starts or replaces the services and waits until all are healthy;
# 5. checks the site through Caddy.
# Roll back: run it again with the previous SHA (cat /opt/superme/.env.previous). Migrations are not undone.
set -euo pipefail

cd "$(dirname "$0")"
SHA="${1:-}"
echo "$SHA" | grep -Eq '^[0-9a-f]{40}$' || { echo "Usage: $0 <full 40-character commit SHA>"; exit 1; }
[ -f .env ] || { echo ".env missing: run setup.sh first"; exit 1; }
for k in SITE_HOST TURNSTILE_SECRET EMAIL_FROM POSTGRES_PASSWORD REDIS_PASSWORD COOKIE_SECRET OTP_HMAC_KEY REVALIDATE_SECRET; do
  grep -Eq "^$k=.+" .env || { echo "$k is empty in .env"; exit 1; }
done

CURRENT=$(grep -E '^IMAGE_TAG=' .env | cut -d= -f2-)
if [ -n "$CURRENT" ] && [ "$CURRENT" != "$SHA" ]; then echo "$CURRENT" > .env.previous; fi
sed -i "s|^IMAGE_TAG=.*|IMAGE_TAG=$SHA|" .env
echo "== Releasing $SHA (previous: ${CURRENT:-none})"

# Compose pulls any image it does not have yet; a tag is a commit SHA and never changes, so a present image is current.
docker compose up -d --wait postgres redis
echo "== Migrations"
docker compose run --rm migrate
echo "== Services"
docker compose up -d --remove-orphans --wait --wait-timeout 300
docker compose ps

HOST=$(grep -E '^SITE_HOST=' .env | cut -d= -f2-)
# A real host has a Let's Encrypt certificate; "localhost" (local testing only) has Caddy's self-signed one.
K=""; [ "$HOST" = localhost ] && K="-k"
echo "== Checking https://$HOST"
for path in /api/healthz /api/v1/health; do
  code=$(curl $K -s -o /dev/null -w '%{http_code}' --max-time 20 --resolve "$HOST:443:127.0.0.1" "https://$HOST$path" || true)
  echo "$path -> $code"
  [ "$code" = 200 ] || { echo "Check failed. Logs: docker compose logs --tail 100 web api"; exit 1; }
done
code=$(curl $K -s -o /dev/null -w '%{http_code}' --max-time 20 --resolve "$HOST:443:127.0.0.1" -X POST "https://$HOST/api/revalidate" || true)
echo "/api/revalidate from outside -> $code (must be 404)"
[ "$code" = 404 ] || { echo "The internal purge route is reachable from outside: stop and investigate"; exit 1; }
echo "Released $SHA."
