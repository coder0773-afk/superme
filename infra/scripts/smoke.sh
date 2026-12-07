#!/usr/bin/env bash
# Post-deploy smoke test (SM-017). Read-only: sends no data that changes state and signs nobody in.
#   infra/scripts/smoke.sh https://staging.example.com [example-profile-handle]
# Exit 0 when every check passes; otherwise lists the failures and exits 1.
set -u
SITE="${1:?usage: smoke.sh <site-url> [profile-handle]}"
SITE="${SITE%/}"
PROFILE="${2:-}"
fail=0

# status <method> <path> -> HTTP status code ("000" when unreachable)
status() { curl -s -o /dev/null -w '%{http_code}' --max-time 15 -X "$1" "$SITE$2"; }
expect() { # expect <label> <method> <path> <allowed codes...>
  local label=$1 method=$2 path=$3; shift 3
  local got; got=$(status "$method" "$path")
  for want in "$@"; do [ "$got" = "$want" ] && { echo "ok    $label ($got)"; return; }; done
  echo "FAIL  $label: $method $path returned $got, expected $*"; fail=1
}

expect "home page" GET / 200
expect "web liveness" GET /api/healthz 200
expect "API health through the site" GET /api/v1/health 200
# The browser API reaches the API service and answers JSON (SM-043): signed out, /me is 401, not a 500 or HTML.
body=$(curl -s --max-time 15 -w '\n%{http_code}' "$SITE/api/v1/me")
code=${body##*$'\n'}
if [ "$code" = 401 ] && printf '%s' "$body" | grep -q '"error"'; then echo "ok    /api/v1/me signed out (401 JSON)"; else echo "FAIL  /api/v1/me signed out returned $code"; fail=1; fi
expect "unknown profile is not found" GET "/no-such-person-$(date +%s)" 404
expect "internal purge route closed to the internet (SM-023)" POST /api/revalidate 403 404
expect "API-only routes not proxied (SM-015)" GET /api/v1/public/sitemap 404
expect "sitemap" GET /sitemap.xml 200
expect "robots" GET /robots.txt 200

csp=$(curl -sI --max-time 15 "$SITE/" | tr -d '\r' | grep -i '^content-security-policy:' || true)
if printf '%s' "$csp" | grep -q "script-src-attr 'none'"; then echo "ok    CSP present (SM-008)"; else echo "FAIL  CSP missing or without script-src-attr 'none'"; fail=1; fi
hsts=$(curl -sI --max-time 15 "$SITE/" | tr -d '\r' | grep -ic '^strict-transport-security:' || true)
if [ "$hsts" -ge 1 ]; then echo "ok    HSTS present"; else echo "FAIL  HSTS header missing"; fail=1; fi

if [ -n "$PROFILE" ]; then
  expect "public example profile renders" GET "/$PROFILE" 200
  cc=$(curl -sI --max-time 15 "$SITE/api/v1/me" | tr -d '\r' | grep -i '^cache-control:' || true)
  if printf '%s' "$cc" | grep -qi 'no-store'; then echo "ok    /api/v1/me is not cacheable"; else echo "FAIL  /api/v1/me without no-store"; fail=1; fi
fi

[ "$fail" = 0 ] && echo "smoke: all checks passed" || echo "smoke: FAILED"
exit "$fail"
