#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
runtime_dist_root="${TEST_CAPABILITIES_DIST_ROOT:-$repo_root/dist}"
skip_build=0
keep_temp=0
direct_only=0
tc_only=0
direct_timeout_seconds=10
tc_duration="5s"
server_pid=""

usage() {
  cat <<'EOF'
Usage: bash ./scripts/bombadil-rich-smoke.sh [options]

Run a richer local Bombadil regression smoke against deterministic fixture pages.
Requires TEST_CAPABILITIES_BOMBADIL_BIN pointing to a trusted external 0.8.1.
Use a disposable loopback-only environment; --keep-temp retains sensitive traces.
The script:
1. serves examples/bombadil-rich/site on a temporary local port
2. runs the 0.8.1 adapter directly and requires decoded actions
3. runs test-capabilities with a Bombadil-backed config against the same fixture

Options:
  --skip-build                Assume dist/ is already current
  --keep-temp                 Keep the temporary fixture/config/output directory
  --direct-only               Run only the direct Bombadil phase
  --tc-only                   Run only the test-capabilities phase
  --direct-timeout <seconds>  Timeout budget for the direct Bombadil phase (default: 10)
  --tc-duration <duration>    Bombadil duration passed into test-capabilities config (default: 5s)
  -h, --help                  Show this help
EOF
}

cleanup() {
  local status=$?
  if [[ -n "$server_pid" ]]; then
    kill "$server_pid" >/dev/null 2>&1 || true
    wait "$server_pid" 2>/dev/null || true
  fi
  if [[ "$keep_temp" -eq 0 ]]; then
    rm -rf "$tmpdir"
  else
    printf '[info] kept temp fixtures: %s\n' "$tmpdir"
  fi
  return "$status"
}

fail() {
  local label="$1"
  local details="${2-}"
  printf '[fail] %s\n' "$label" >&2
  if [[ -n "$details" ]]; then
    printf '%s\n' "$details" >&2
  fi
  exit 1
}

pass() {
  printf '[pass] %s\n' "$1"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-build)
      skip_build=1
      shift
      ;;
    --keep-temp)
      keep_temp=1
      shift
      ;;
    --direct-only)
      direct_only=1
      shift
      ;;
    --tc-only)
      tc_only=1
      shift
      ;;
    --direct-timeout)
      direct_timeout_seconds="${2-}"
      shift 2
      ;;
    --tc-duration)
      tc_duration="${2-}"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      fail "argument parsing" "unknown option: $1"
      ;;
  esac
done

if [[ "$direct_only" -eq 1 && "$tc_only" -eq 1 ]]; then
  fail "argument parsing" "--direct-only and --tc-only are mutually exclusive"
fi

[[ -n "${TEST_CAPABILITIES_BOMBADIL_BIN:-}" ]] || fail "set TEST_CAPABILITIES_BOMBADIL_BIN to a trusted Bombadil 0.8.1"
[[ "$direct_timeout_seconds" =~ ^[1-9][0-9]*$ && "$tc_duration" =~ ^[1-9][0-9]*(s|m|h|ms)$ ]] || fail "invalid duration"

umask 077
tmpdir="$(mktemp -d "${TMPDIR:-/tmp}/test-capabilities-bombadil-rich-XXXXXX")"
trap cleanup EXIT
export TMPDIR="$tmpdir" TEST_CAPABILITIES_RECEIPTS_DIR="$tmpdir/receipts"

if [[ "$skip_build" -eq 0 ]]; then
  npm --prefix "$repo_root" run build --silent >/dev/null
fi

mkdir -p "$tmpdir/site"
cp -R "$repo_root/examples/bombadil-rich/site/." "$tmpdir/site/"

node "$repo_root/scripts/capability-fixture-server.mjs" "$tmpdir/site" "$tmpdir/server-port" >"$tmpdir/server.log" 2>&1 &
server_pid=$!

for _ in $(seq 1 50); do
  [[ -f "$tmpdir/server-port" ]] && break
  sleep 0.1
done
[[ -f "$tmpdir/server-port" ]] || fail "fixture server startup" "server did not write its port file"
base_url="http://127.0.0.1:$(tr -d '[:space:]' < "$tmpdir/server-port")"

if [[ "$tc_only" -eq 0 ]]; then
  node --input-type=module - "$runtime_dist_root" "$base_url" "$direct_timeout_seconds" <<'EOF'
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const [, , dist, origin, seconds] = process.argv;
const moduleUrl = pathToFileURL(path.resolve(dist, 'core/bombadil-runtime.js'));
const { runBombadil } = await import(moduleUrl);
const run = await runBombadil({ origin, durationMs: Number(seconds) * 1000 });
if (run.dialect !== '0.8.1' || run.status !== 'completed' || run.exitCode !== 0 ||
    run.outcome.basis !== 'evidence' || run.outcome.payload.kind !== 'trace' ||
    !(run.traceSummary?.actions > 0) || run.traceSummary.violations !== 0) {
  console.error(`[fail] direct adapter: ${run.dialect ?? 'unsupported'} ${run.status} ${run.outcome.basis}; expected a clean 0.8.1 action trace`);
  process.exitCode = 1;
} else {
  console.log(`[pass] adapter ${run.dialect}: states=${run.traceSummary.states} actions=${run.traceSummary.actions} bytes=${run.traceBytes}`);
}
EOF
fi

if [[ "$direct_only" -eq 0 ]]; then
  cat > "$tmpdir/bombadil-rich.yaml" <<YAML
version: '2.0'
name: 'Bombadil Rich Fixture'

targets:
  web: '$base_url'

# The fuzzer changes the target, so the operator declares the origin it may change, and this
# smoke runs in a mktemp directory whose receipt store does not survive it (slice S5, D5).
mutation:
  allow_origins: ['$base_url']

receipts:
  ephemeral: true

agents:
  web:
    enabled: true
    type: bombadil
    intensity: normal
    duration: $tc_duration

intelligence:
  self_healing: false
  prediction: false
  correlation: true
  collective: false

quantum:
  enabled: false

chaos:
  enabled: false
YAML

  status=0
  node "$repo_root/bin/test-capabilities" test --quick --json --config "$tmpdir/bombadil-rich.yaml" --target "$base_url" >"$tmpdir/tc.stdout" 2>"$tmpdir/tc.stderr" || status=$?
  # This sensor does not measure coverage. Even a clean action trace MUST NOT verify the suite.
  [[ "$status" -eq 1 ]] || fail "test-capabilities Bombadil run" "expected unverified exit 1, got $status"
  node --input-type=module - "$tmpdir/tc.stdout" "$base_url" <<'EOF'
import { readFileSync } from 'node:fs';
const [, , file, origin] = process.argv;
try {
  const { summary, result } = JSON.parse(readFileSync(file, 'utf8'));
  const [receipt] = result.mutations;
  const [obs] = result.observations;
  const decoded = obs.evidence.find(line => /^decoded: states=\d+ actions=[1-9]\d* violations=0$/.test(line));
  if (summary.health !== 'fail' || summary.findings !== 0 || summary.coverage.status !== 'unmeasured' ||
      summary.determination.value !== 'unverified' || result.mutations.length !== 1 ||
      receipt.step_id !== 'web.bombadil' || receipt.outcome !== 'applied' || receipt.subject !== origin ||
      result.observations.length !== 1 || obs.agent !== 'web' || obs.subject !== origin || obs.status !== 'passed' ||
      obs.outcome.basis !== 'evidence' || obs.outcome.class !== 'success' || obs.outcome.payload.kind !== 'trace' ||
      !obs.evidence.includes('dialect: 0.8.1') || !decoded) throw new Error();
  console.log(`[pass] CLI ${decoded} receipt=applied coverage=unmeasured determination=unverified`);
} catch {
  console.error('[fail] expected one clean 0.8.1 action trace and applied receipt, not a verified suite');
  process.exitCode = 1;
}
EOF
fi

pass "bombadil richer smoke complete"
