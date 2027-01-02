#!/usr/bin/env bash
# Focused tests for the Claude Code cloud helpers. No secret values printed.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=lib.sh
source "$ROOT/.claude/cloud/lib.sh"

fail() { echo "FAIL: $*" >&2; exit 1; }
pass() { echo "PASS: $*"; }

# Exercise direct bootstrap without the environment cap's process-group kill.
(
  root="$(mktemp -d)"
  trap 'rm -rf "$root"' EXIT
  export LGI_STATE_DIR="$root/state" PATH="$root/bin:$PATH"
  mkdir -p "$root/.claude/cloud" "$root/bin"
  cp "$ROOT/.claude/cloud/"{setup.sh,lib.sh} "$root/.claude/cloud/"
  cat >"$root/.claude/cloud/clis.sh" <<'EOF'
id() { echo 0; }
lgi_install_clis() { :; }
lgi_ensure_pg16() { echo pg >>"$LGI_STATE_DIR/events"; }
lgi_pin_local_db_env() { :; }
lgi_pin_anonymous_convex_env() { :; }
lgi_install_deps() { :; }
lgi_stop_orphan_convex_backend() { :; }
pnpm() { echo "$DEBIAN_FRONTEND $PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD $*" >>"$LGI_STATE_DIR/events"; }
# Stop before touching a real cluster.
lgi_pg16_bin() {
  for _ in {1..100}; do grep -q playwright "$LGI_STATE_DIR/events" && break; sleep 0.05; done
  return 17
}
EOF
  cat >"$root/bin/dpkg" <<'EOF'
#!/usr/bin/env bash
echo "$DEBIAN_FRONTEND $*" >>"$LGI_STATE_DIR/events"
if [ -n "${BLOCK_RECOVERY:-}" ]; then
  for _ in {1..100}; do [ -f "$LGI_STATE_DIR/release" ] && break; sleep 0.05; done
fi
echo recovered >>"$LGI_STATE_DIR/events"
EOF
  chmod +x "$root/bin/dpkg"
  setup="$root/.claude/cloud/setup.sh"
  BLOCK_RECOVERY=1 bash "$setup" >/dev/null &
  setup_pid=$!
  for _ in {1..100}; do [ -s "$LGI_STATE_DIR/events" ] && break; sleep 0.05; done
  kill -TERM "$setup_pid"
  touch "$LGI_STATE_DIR/release"
  rc=0
  wait "$setup_pid" || rc=$?
  [ "$rc" = 143 ] || fail "interrupted setup exit"
  expected='noninteractive --configure -a
recovered'
  [ "$(cat "$LGI_STATE_DIR/events")" = "$expected" ] || fail "setup must wait for recovery before exiting"
  : >"$LGI_STATE_DIR/events"
  rc=0
  bash "$setup" >/dev/null || rc=$?
  [ "$rc" = 17 ] || fail "stub setup exit"
  [ "$(cat "$LGI_STATE_DIR/events")" = "$expected
pg
noninteractive 0 exec playwright install --with-deps chromium webkit" ] || fail "recover once before either package install"
)
pass "noninteractive browser install after an interrupted setup"

lgi_is_anonymous_deployment "anonymous:anonymous-agent" || fail "exact anonymous"
lgi_is_anonymous_deployment "anonymous:other" && fail "other anonymous name"
lgi_is_anonymous_deployment "local:cli" && fail "local selector"
lgi_is_convex_loopback_url "http://127.0.0.1:3210" || fail "loopback ip:3210"
lgi_is_convex_loopback_url "http://localhost:3210" || fail "loopback host:3210"
lgi_is_convex_loopback_url "https://localhost.example.com" && fail "localhost.example.com"
lgi_is_convex_loopback_url "https://evil.example/?localhost" && fail "query localhost"
lgi_is_convex_loopback_url "http://127.0.0.1:3000" && fail "wrong loopback port"
lgi_is_convex_loopback_url "http://127.0.0.1:3210/evil" && fail "loopback path"
[ "$(lgi_selector_class "https://localhost.example.com")" != loopback ] || fail "class localhost.example.com"
[ "$(lgi_selector_class "https://evil.example/?localhost")" != loopback ] || fail "class query localhost"
[ "$(lgi_selector_class "https://happy-animal-123.convex.cloud")" = hosted-convex ] || fail "convex cloud host"
[ "$(lgi_selector_class "postgres://u@ep-x.us-east-1.aws.neon.tech/db")" = hosted-neon ] || fail "neon host"
pass "malformed and hosted selectors"

tmp="$(mktemp)"
printf 'CONVEX_DEPLOYMENT=anonymous:anonymous-agent\nNEXT_PUBLIC_CONVEX_URL=http://127.0.0.1:3210\n' > "$tmp"
lgi_require_anonymous_convex_file "$tmp" || fail "exact anonymous file"
printf 'CONVEX_DEPLOYMENT=\nNEXT_PUBLIC_CONVEX_URL=\n' > "$tmp"
lgi_require_anonymous_convex_file "$tmp" || fail "empty file selectors"
printf 'CONVEX_DEPLOYMENT=prod:deployment\n' > "$tmp"
if lgi_require_anonymous_convex_file "$tmp" 2>/dev/null; then
  fail "prod file should refuse"
fi
printf 'CONVEX_DEPLOYMENT=local:cli\n' > "$tmp"
if lgi_require_anonymous_convex_file "$tmp" 2>/dev/null; then
  fail "local file should refuse"
fi
printf 'CONVEX_DEPLOYMENT=http://127.0.0.1:3210\n' > "$tmp"
if lgi_require_anonymous_convex_file "$tmp" 2>/dev/null; then
  fail "loopback deployment selector should refuse"
fi
printf 'CONVEX_DEPLOYMENT=data:text/plain;charset=utf-8;base64,e30=\n' > "$tmp"
if lgi_require_anonymous_convex_file "$tmp" 2>/dev/null; then
  fail "data-uri deployment should refuse"
fi
printf 'NEXT_PUBLIC_CONVEX_URL=https://localhost.example.com\n' > "$tmp"
if lgi_require_anonymous_convex_file "$tmp" 2>/dev/null; then
  fail "evil convex URL file should refuse"
fi
rm -f "$tmp"
pass "file selector gates"

pin_state="$(
  CONVEX_DEPLOYMENT= NEXT_PUBLIC_CONVEX_URL= bash -c '
    set -euo pipefail
    source "$1"
    lgi_pin_anonymous_convex_env
    if [ -z "${CONVEX_DEPLOYMENT+x}" ]; then echo deployment_unset; else echo deployment_set; fi
    if [ -z "${NEXT_PUBLIC_CONVEX_URL+x}" ]; then echo url_unset; else echo url_set; fi
  ' bash "$ROOT/.claude/cloud/lib.sh"
)"
printf '%s\n' "$pin_state" | grep -qx deployment_unset || fail "empty process CONVEX_DEPLOYMENT must unset"
printf '%s\n' "$pin_state" | grep -qx url_unset || fail "empty process NEXT_PUBLIC_CONVEX_URL must unset"
if CONVEX_DEPLOYMENT=prod:foo bash -c 'set -euo pipefail; source "$1"; lgi_pin_anonymous_convex_env' bash "$ROOT/.claude/cloud/lib.sh" 2>/dev/null; then
  fail "hosted process selector must refuse"
fi
if NEXT_PUBLIC_CONVEX_URL='https://evil.example/?localhost' bash -c 'set -euo pipefail; source "$1"; lgi_pin_anonymous_convex_env' bash "$ROOT/.claude/cloud/lib.sh" 2>/dev/null; then
  fail "evil process URL must refuse"
fi
pass "empty and hosted process selectors"

lgi_jwks_has_signing_keys '{"keys":[{"kty":"EC","crv":"P-256","x":"a","y":"b"}]}' || fail "valid EC keyset"
lgi_jwks_has_signing_keys '{"keys":[]}' && fail "empty keys array"
lgi_jwks_has_signing_keys '{}' && fail "missing keys"
lgi_jwks_has_signing_keys 'not-json' && fail "invalid json"
lgi_jwks_has_signing_keys '{"keys":[{"kty":"oct"}]}' && fail "non-signing kty"
pass "JWKS signing-key parse"

prev_status="${LGI_AUTH_STATUS}"
auth_status="$(mktemp)"
LGI_AUTH_STATUS="$auth_status"
rm -f "$auth_status"
if lgi_require_auth_ready 2>/dev/null; then
  fail "missing status must refuse"
fi
printf '1\n' > "$auth_status"
if lgi_require_auth_ready 2>/dev/null; then
  fail "failed status must refuse"
fi
printf '0\n' > "$auth_status"
lgi_require_auth_ready || fail "status 0 must pass"
if CONVEX_DEPLOYMENT=prod:x LGI_AUTH_STATUS="$auth_status" bash "$ROOT/.claude/cloud/configure-convex-auth.sh" 2>/dev/null; then
  fail "configure must fail on hosted selector"
fi
[ "$(tr -d '[:space:]' < "$auth_status")" = 1 ] || fail "configure failure must write status 1"
LGI_AUTH_STATUS="$auth_status"
if lgi_require_auth_ready 2>/dev/null; then
  fail "consumer must see configure failure"
fi
rm -f "$auth_status"
LGI_AUTH_STATUS="$prev_status"
pass "auth failure propagation"

lgi_forbidden_env_local_key EVE_CLIENT_ID || fail "EVE_CLIENT_ID must be forbidden"
lgi_forbidden_env_local_key CONVEX_DEPLOYMENT || fail "CONVEX_DEPLOYMENT must be forbidden"
lgi_forbidden_env_local_key DATABASE_URL && fail "DATABASE_URL must not be forbidden"
pass "forbidden .env.local keys"

# A fake backend on an unused port: one child of this shell, one orphan.
prev_port="$LGI_CONVEX_PORT"
LGI_CONVEX_PORT=39917
bash -c 'exec -a "convex-local-backend --port 39917" sleep 30' &
child_pid=$!
orphan_pid="$(setsid bash -c 'bash -c '\''exec -a "convex-local-backend --port 39917" sleep 30'\'' >/dev/null 2>&1 & echo $!')"
sleep 0.2
orphan_ppid="$(ps -o ppid= -p "$orphan_pid" | tr -d ' ')"
lgi_stop_orphan_convex_backend
sleep 0.2
kill -0 "$child_pid" 2>/dev/null || fail "backend with a live parent must survive"
kill "$child_pid" 2>/dev/null || true
if [ "$orphan_ppid" = 1 ]; then
  # Init reaps on its own schedule; a zombie has already stopped.
  orphan_state="$(ps -o stat= -p "$orphan_pid" 2>/dev/null || true)"
  case "$orphan_state" in "" | Z*) ;; *) fail "orphaned backend must stop" ;; esac
  pass "orphaned convex backend cleanup"
else
  kill "$orphan_pid" 2>/dev/null || true
  echo "SKIP: orphaned convex backend cleanup (orphans reparent to a subreaper here)"
fi
LGI_CONVEX_PORT="$prev_port"

if [ -x "${LGI_PG16_BIN}/psql" ] && "${LGI_PG16_BIN}/pg_isready" -h localhost -p 5433 -U lgi -d lgi_tools >/dev/null 2>&1; then
  lgi_sde_ready "$LGI_LOCAL_DB_URL" || fail "live cluster must satisfy full fixture census"
  report="$(lgi_sde_report "$LGI_LOCAL_DB_URL")"
  printf '%s\n' "$report" | grep -q '^market_prices=' || fail "live report market_prices"
  printf '%s\n' "$report" | grep -q '^sites=' || fail "live report sites"
  empty_db="lgi_sde_empty_$$"
  "${LGI_PG16_BIN}/createdb" -h localhost -p 5433 -U lgi "$empty_db"
  if lgi_sde_ready "postgres://lgi:lgi@localhost:5433/${empty_db}" 2>/dev/null; then
    "${LGI_PG16_BIN}/dropdb" -h localhost -p 5433 -U lgi "$empty_db"
    fail "empty database must fail SDE census"
  fi
  "${LGI_PG16_BIN}/dropdb" -h localhost -p 5433 -U lgi "$empty_db"
  pass "live and empty SDE census"
else
  echo "SKIP: live SDE census (postgres not ready)"
fi

# Dummy values only — never read the environment's real secrets.
eve_line="$(EVE_CLIENT_ID=dummy EVE_CLIENT_SECRET=dummy lgi_eve_runtime_secret_presence)"
[ "$eve_line" = "EVE runtime secrets: present" ] || fail "eve presence"
printf '%s' "$eve_line" | grep -qi dummy && fail "eve presence leaked a value"
eve_line="$(unset EVE_CLIENT_ID EVE_CLIENT_SECRET; lgi_eve_runtime_secret_presence)"
[ "$eve_line" = "EVE runtime secrets: absent" ] || fail "eve absence"
pass "EVE secret presence is names-only"

cred_line="$(
  VERCEL_TOKEN=proxyinjected NEON_API_KEY=dummy-neon-value \
    LGI_CONVEX_STAGING_DEPLOY_KEY=dummy-convex-value EVE_CLIENT_SECRET=dummy-eve-value \
    bash -c 'unset VERCEL_AUTOMATION_BYPASS_SECRET; source "$1"; lgi_hosted_credential_summary' _ "$ROOT/.claude/cloud/lib.sh"
)"
printf '%s' "$cred_line" | grep -q 'VERCEL_TOKEN=proxy' || fail "proxyinjected placeholder"
printf '%s' "$cred_line" | grep -q 'NEON_API_KEY=set' || fail "set credential"
printf '%s' "$cred_line" | grep -q 'VERCEL_AUTOMATION_BYPASS_SECRET=missing' || fail "missing credential"
printf '%s' "$cred_line" | grep -q dummy && fail "credential summary leaked a value"
pass "hosted credential summary is names-only"

prev_state="$LGI_STATE_DIR"
LGI_STATE_DIR="$(mktemp -d)"
LGI_PROVISIONED_MARKER="$LGI_STATE_DIR/provisioned"
LGI_SETUP_STATUS="$LGI_STATE_DIR/setup.status"
lgi_setup_summary | grep -q '^provisioned=no last setup: none recorded$' || fail "summary before setup"
lgi_write_setup_status 1 "postgres: SDE" 412
grep -q '^result=failed exit=1 phase=postgres: SDE seconds=412 finished=' "$LGI_SETUP_STATUS" || fail "failed status"
lgi_write_setup_status 0 done 251
touch "$LGI_PROVISIONED_MARKER"
lgi_setup_summary | grep -q '^provisioned=yes last setup: result=ok exit=0 phase=done seconds=251 ' || fail "summary after setup"
rm -rf "$LGI_STATE_DIR"
LGI_STATE_DIR="$prev_state"
LGI_PROVISIONED_MARKER="$LGI_STATE_DIR/provisioned"
LGI_SETUP_STATUS="$LGI_STATE_DIR/setup.status"
pass "setup status and summary"

deps_dir="$(mktemp -d)"
(
  cd "$deps_dir"
  LGI_STATE_DIR="$deps_dir/state"
  LGI_LOCK_HASH="$LGI_STATE_DIR/pnpm-lock.sha256"
  mkdir -p bin node_modules "$LGI_STATE_DIR"
  printf '#!/bin/sh\necho fake-pnpm "$@"\n' > bin/pnpm && chmod +x bin/pnpm
  PATH="$deps_dir/bin:$PATH"
  echo 'lockfileVersion: 9' > pnpm-lock.yaml
  lgi_install_deps | grep -q '^fake-pnpm install' || fail "install runs without a recorded hash"
  touch node_modules/.modules.yaml
  lgi_install_deps | grep -q 'skipped: lockfile unchanged' || fail "install skips on an unchanged lockfile"
  rm node_modules/.modules.yaml
  lgi_install_deps | grep -q '^fake-pnpm install' || fail "install runs when node_modules is missing"
  touch node_modules/.modules.yaml
  echo 'lockfileVersion: 9 # changed' > pnpm-lock.yaml
  lgi_install_deps | grep -q '^fake-pnpm install' || fail "install reruns after a lockfile change"
) || exit 1
rm -rf "$deps_dir"
pass "dependency install skips an unchanged lockfile"

# A killed orphan stays a zombie until PID 1 reaps it, and `kill -0` still
# succeeds on a zombie, so check the process state instead.
child_running() {
  case "$(ps -o stat= -p "$1" 2>/dev/null)" in
    '' | Z*) return 1 ;;
    *) return 0 ;;
  esac
}

# A setup.sh that overruns the cap, with a child that would outlive it.
cap_root="$(mktemp -d)"
mkdir -p "$cap_root/.claude/cloud"
cp "$ROOT/.claude/cloud/environment-setup.sh" "$ROOT/.claude/cloud/lib.sh" "$cap_root/.claude/cloud/"
cat >"$cap_root/.claude/cloud/setup.sh" <<'EOF2'
#!/usr/bin/env bash
sleep 300 &
echo $! >"$LGI_STATE_DIR/child.pid"
sleep 300
EOF2
chmod +x "$cap_root/.claude/cloud/setup.sh"
cap_start=$SECONDS
LGI_STATE_DIR="$cap_root/state" LGI_SETUP_CAP_SECONDS=2 bash "$cap_root/.claude/cloud/environment-setup.sh"
cap_rc=$?
[ "$cap_rc" = 0 ] || fail "environment-setup exits 0 when setup.sh overruns"
[ $((SECONDS - cap_start)) -lt 25 ] || fail "environment-setup stops at the cap"
grep -q 'hit the 2s cap' "$cap_root/state/environment-setup.log" || fail "cap is logged"
cap_child="$(cat "$cap_root/state/child.pid")"
sleep 0.5
child_running "$cap_child" && fail "setup.sh children are stopped at the cap"
rm -rf "$cap_root"
pass "environment setup caps setup.sh and stops its children"

# A setup.sh that ignores TERM must still be stopped once the grace period
# ends; the force kill has to come before the wait, or the wait never ends.
cap_root="$(mktemp -d)"
mkdir -p "$cap_root/.claude/cloud"
cp "$ROOT/.claude/cloud/environment-setup.sh" "$ROOT/.claude/cloud/lib.sh" "$cap_root/.claude/cloud/"
cat >"$cap_root/.claude/cloud/setup.sh" <<'EOF2'
#!/usr/bin/env bash
trap '' TERM
bash -c 'trap "" TERM; sleep 300' &
echo $! >"$LGI_STATE_DIR/child.pid"
sleep 300
EOF2
chmod +x "$cap_root/.claude/cloud/setup.sh"
cap_start=$SECONDS
LGI_STATE_DIR="$cap_root/state" LGI_SETUP_CAP_SECONDS=2 bash "$cap_root/.claude/cloud/environment-setup.sh"
cap_rc=$?
[ "$cap_rc" = 0 ] || fail "environment-setup exits 0 when setup.sh ignores TERM"
[ $((SECONDS - cap_start)) -lt 40 ] || fail "environment-setup force-stops a setup.sh that ignores TERM"
grep -q 'hit the 2s cap' "$cap_root/state/environment-setup.log" || fail "cap is logged when TERM is ignored"
cap_child="$(cat "$cap_root/state/child.pid")"
sleep 0.5
child_running "$cap_child" && fail "TERM-ignoring children are stopped at the cap"
rm -rf "$cap_root"
pass "environment setup force-stops a setup.sh that ignores TERM"

echo "lib.test.sh: all assertions passed"
