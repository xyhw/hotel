#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${BASE_URL:-http://127.0.0.1:3000}"
OPENID="${SMOKE_OPENID:-smoke-openid}"
# 生产实例（NODE_ENV=production）禁用 dev-login（返回 403）；此时可用 SMOKE_TOKEN 注入已有会话令牌。
# 两者都不可用时，脚本降级为「仅匿名断言」并打印 [smoke][SKIP] 说明，不再直接判失败。
SMOKE_TOKEN="${SMOKE_TOKEN:-}"
SKIPPED=0

log() { echo "[smoke] $*"; }
skip() { echo "[smoke][SKIP] $*"; SKIPPED=$((SKIPPED + 1)); }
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

# 取 token：优先 SMOKE_TOKEN，其次 dev-login（仅非生产环境可用）
TOKEN=""
if [[ -n "$SMOKE_TOKEN" ]]; then
  TOKEN="$SMOKE_TOKEN"
  log "token 来源：SMOKE_TOKEN（跳过 dev-login）"
else
  log "dev-login"
  login_code=$(curl -s -o /tmp/hotelradar-smoke.out -w "%{http_code}" "$BASE_URL/api/auth/dev-login?openid=$OPENID") || fail "dev-login request failed"
  if [[ "$login_code" == "403" ]]; then
    skip "dev-login 被禁用（403，生产环境）且未提供 SMOKE_TOKEN → 仅跑匿名断言"
  elif [[ "$login_code" != "200" ]]; then
    fail "dev-login expected 200, got $login_code"
  else
    TOKEN=$(node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const j=JSON.parse(s);process.stdout.write(j.token||j.data?.token||'')}catch(e){process.stdout.write('')}})" < /tmp/hotelradar-smoke.out)
    [[ -n "$TOKEN" ]] || fail "dev-login token empty"
    log "dev-login OK (token_len=${#TOKEN})"
  fi
fi

# 匿名断言：无 token 一律 401
code=$(curl -s -o /tmp/hotelradar-smoke.out -w "%{http_code}" "$BASE_URL/api/auth/me")
[[ "$code" == "401" ]] || fail "auth/me without token expected 401, got $code"
log "auth/me no-token OK (401)"

code=$(curl -s -o /tmp/hotelradar-smoke.out -w "%{http_code}" "$BASE_URL/api/admin/dashboard")
[[ "$code" == "401" ]] || fail "admin/dashboard without token expected 401, got $code"
log "admin/dashboard no-token OK (401)"

code=$(curl -s -o /tmp/hotelradar-smoke.out -w "%{http_code}" "$BASE_URL/api/admin/monitors")
[[ "$code" == "401" ]] || fail "admin/monitors without token expected 401, got $code"
log "admin/monitors no-token OK (401)"

# 鉴权断言：仅在拿到 token 时执行
if [[ -n "$TOKEN" ]]; then
  code=$(curl -s -o /tmp/hotelradar-smoke.out -w "%{http_code}" -H "Authorization: Bearer $TOKEN" "$BASE_URL/api/auth/me")
  [[ "$code" == "200" ]] || fail "auth/me with token expected 200, got $code"
  log "auth/me with token OK (200)"

  code=$(curl -s -o /tmp/hotelradar-smoke.out -w "%{http_code}" -H "Authorization: Bearer $TOKEN" "$BASE_URL/api/admin/dashboard")
  [[ "$code" == "200" ]] || fail "admin/dashboard with token expected 200, got $code"
  log "admin/dashboard with token OK (200)"

  code=$(curl -s -o /tmp/hotelradar-smoke.out -w "%{http_code}" -H "Authorization: Bearer $TOKEN" "$BASE_URL/api/admin/monitors")
  [[ "$code" == "200" ]] || fail "admin/monitors with token expected 200, got $code"
  log "admin/monitors with token OK (200)"
else
  skip "auth/me、admin/dashboard、admin/monitors 的鉴权断言（无可用 token）"
fi

if [[ "$SKIPPED" -gt 0 ]]; then
  log "PASSED（匿名断言全绿；$SKIPPED 项跳过）"
else
  log "ALL PASSED"
fi
