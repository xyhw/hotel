#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${BASE_URL:-http://127.0.0.1:3000}"
OPENID="${SMOKE_OPENID:-smoke-openid}"

log() { echo "[smoke] $*"; }
fail() { echo "[smoke][FAIL] $*" >&2; exit 1; }

check_http_200() {
  local name="$1"
  local url="$2"
  local code
  code=$(curl -s -o /tmp/hotelradar-smoke.out -w "%{http_code}" "$url")
  [[ "$code" == "200" ]] || fail "$name expected 200, got $code"
  log "$name OK (200)"
}

check_http_401() {
  local name="$1"
  local url="$2"
  local code
  code=$(curl -s -o /tmp/hotelradar-smoke.out -w "%{http_code}" "$url")
  [[ "$code" == "401" ]] || fail "$name expected 401, got $code"
  log "$name OK (401)"
}

log "BASE_URL=$BASE_URL"

check_http_200 "health" "$BASE_URL/health"
check_http_200 "api_health" "$BASE_URL/api/health"

log "dev-login"
login_json=$(curl -sS "$BASE_URL/api/auth/dev-login?openid=$OPENID") || fail "dev-login request failed"
TOKEN=$(printf '%s' "$login_json" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const j=JSON.parse(s);process.stdout.write(j.token||j.data?.token||'')}catch(e){process.stdout.write('')}})")
[[ -n "$TOKEN" ]] || fail "dev-login token empty"
log "dev-login OK (token_len=${#TOKEN})"

code=$(curl -s -o /tmp/hotelradar-smoke.out -w "%{http_code}" "$BASE_URL/api/auth/me")
[[ "$code" == "401" ]] || fail "auth/me without token expected 401, got $code"
log "auth/me no-token OK (401)"

code=$(curl -s -o /tmp/hotelradar-smoke.out -w "%{http_code}" -H "Authorization: Bearer $TOKEN" "$BASE_URL/api/auth/me")
[[ "$code" == "200" ]] || fail "auth/me with token expected 200, got $code"
log "auth/me with token OK (200)"

code=$(curl -s -o /tmp/hotelradar-smoke.out -w "%{http_code}" "$BASE_URL/api/admin/dashboard")
[[ "$code" == "401" ]] || fail "admin/dashboard without token expected 401, got $code"
log "admin/dashboard no-token OK (401)"

code=$(curl -s -o /tmp/hotelradar-smoke.out -w "%{http_code}" -H "Authorization: Bearer $TOKEN" "$BASE_URL/api/admin/dashboard")
[[ "$code" == "200" ]] || fail "admin/dashboard with token expected 200, got $code"
log "admin/dashboard with token OK (200)"

code=$(curl -s -o /tmp/hotelradar-smoke.out -w "%{http_code}" "$BASE_URL/api/admin/monitors")
[[ "$code" == "401" ]] || fail "admin/monitors without token expected 401, got $code"
log "admin/monitors no-token OK (401)"

code=$(curl -s -o /tmp/hotelradar-smoke.out -w "%{http_code}" -H "Authorization: Bearer $TOKEN" "$BASE_URL/api/admin/monitors")
[[ "$code" == "200" ]] || fail "admin/monitors with token expected 200, got $code"
log "admin/monitors with token OK (200)"

log "ALL PASSED"
